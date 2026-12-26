import type { DatabaseSync } from 'node:sqlite'

import type { CandidateStatus } from '../contracts/candidate'
import { CANDIDATE_GATE_MAX_ATTEMPTS } from '../contracts/candidateJobIds'
import { internalAnalysisGateSql } from '../candidates/candidatePriority'

/**
 * 初读作业的存储操作（S3）：FIFO 占用、超时/失败清扫、会话查询。
 * 每次状态变化都只经 CAS（status + gate_session_id），不原地覆盖已判结论；
 * 失败只是“这次处理没成”（gate_failed，可重试），不是内容结论。
 */
export type GateClaim = Readonly<{
  id: string
  contentKind: string
  imageState: string
  imageError?: string
  attempts: number
}>

/** 初读占用超时清扫结果：释放重排数 + 达到上限失败数。 */
export type GateTimeoutSweep = Readonly<{
  requeued: number
  failed: number
}>

type GateCandidateRow = {
  id: string
  content_kind: string
  image_state: string
  image_error: string | null
  gate_attempts: number
}

function rollback(database: DatabaseSync): void {
  try {
    database.exec('rollback')
  } catch {
    // 事务已结束（例如触发器自动回滚）时忽略；错误仍由调用方上抛。
  }
}

export type GateBatchClaim = Readonly<{ sessionId: string; claim: GateClaim }>

/** 当前有没有一条待初读已被占用（gate_session_id 非空）：有就返回它的 id，没有返回 undefined。 */
export function inFlightGateId(database: DatabaseSync): string | undefined {
  const row = database.prepare(
    `select id from we_media_candidate
      where status = 'pending_gate' and gate_session_id is not null
      order by gate_claimed_at asc, id asc limit 1`
  ).get() as { id: string } | undefined
  return row?.id
}

/** 有没有尚未被占用（gate_session_id is null）的待初读候选：expiry job 用它自愈积压。 */
export function hasPendingGate(database: DatabaseSync): boolean {
  return database.prepare(
    `select 1 as found from we_media_candidate
      where status = 'pending_gate' and gate_session_id is null limit 1`
  ).get() !== undefined
}

/** CAS 占用最老的待初读候选（entered_at asc, id asc）：写 gate_session_id/gate_claimed_at/gate_attempts+1。 */
export function claimNextPendingGate(
  database: DatabaseSync,
  sessionId: string,
  nowMs: number
): GateClaim | null {
  return claimNextPendingGates(database, [sessionId], nowMs)[0]?.claim ?? null
}

/**
 * 一次原子领取最多 `sessionIds.length` 条最老 pending_gate（§9.37.2）：
 * 每条用各自 sessionId/CAS 占用，不建批次表、不加列；领不到更多就提前返回。
 */
export function claimNextPendingGates(
  database: DatabaseSync,
  sessionIds: readonly string[],
  nowMs: number
): readonly GateBatchClaim[] {
  if (sessionIds.length === 0) return []
  database.exec('begin immediate')
  try {
    const total = sessionIds.length
    const predicate = internalAnalysisGateSql()
    const baseSelect = `select id, content_kind, image_state, image_error, gate_attempts
        from we_media_candidate
       where status = 'pending_gate' and gate_session_id is null`
    const readRows = (clause: string, limit: number): GateCandidateRow[] => database.prepare(
      `${baseSelect} ${clause} order by entered_at asc, id asc limit ?`
    ).all(...predicate.params, limit) as unknown as GateCandidateRow[]
    const internalRows = readRows(`and ${predicate.sql}`, total)
    const ordinaryRows = readRows(`and not coalesce(${predicate.sql}, 0)`, total)
    let selected: GateCandidateRow[]
    if (internalRows.length === 0) {
      selected = ordinaryRows.slice(0, total)
    } else if (ordinaryRows.length === 0) {
      selected = internalRows.slice(0, total)
    } else if (total === 1) {
      // N=1 时内部分析优先（普通只有一条队列时也遵守这一条，不饿死由 N>1 的留席保证）。
      selected = internalRows.slice(0, 1)
    } else {
      // 同时有内部分析与普通：内部分析最多占 N-1 席，至少留 1 席给普通；内部分析不足用普通补满。
      const internalTake = Math.min(internalRows.length, total - 1)
      const ordinaryTake = Math.min(ordinaryRows.length, total - internalTake)
      selected = [...internalRows.slice(0, internalTake), ...ordinaryRows.slice(0, ordinaryTake)]
    }
    const out: GateBatchClaim[] = []
    for (let index = 0; index < selected.length; index += 1) {
      const row = selected[index]!
      const sessionId = sessionIds[index]!
      const changed = database.prepare(
        `update we_media_candidate
            set gate_session_id = ?, gate_claimed_at = ?, gate_attempts = gate_attempts + 1,
                gate_last_attempt_at = ?, updated_at = ?
          where id = ? and status = 'pending_gate' and gate_session_id is null`
      ).run(sessionId, nowMs, nowMs, nowMs, row.id)
      if (Number(changed.changes) !== 1) break
      out.push(Object.freeze({
        sessionId,
        claim: Object.freeze({
          id: row.id,
          contentKind: row.content_kind,
          imageState: row.image_state,
          ...(row.image_error === null ? {} : { imageError: row.image_error }),
          attempts: row.gate_attempts + 1
        })
      }))
    }
    database.exec('commit')
    return Object.freeze(out)
  } catch (error) {
    rollback(database)
    throw error
  }
}

function failGateRow(
  database: DatabaseSync,
  row: Readonly<{ id: string; sessionId: string | null }>,
  reason: string,
  nowMs: number
): boolean {
  const changed = database.prepare(
    `update we_media_candidate
        set status = 'gate_failed', status_reason = ?, status_by = 'candidate-gate', status_at = ?,
            gate_last_error = ?, gate_last_attempt_at = coalesce(gate_last_attempt_at, ?),
            gate_session_id = null, gate_claimed_at = null, updated_at = ?
      where id = ? and status = 'pending_gate' and gate_session_id is ?`
  ).run(reason, nowMs, reason, nowMs, nowMs, row.id, row.sessionId)
  if (Number(changed.changes) !== 1) return false
  database.prepare(
    `insert into we_media_candidate_decision (
      candidate_id, kind, from_status, to_status, outcome, reason,
      decided_by_kind, decided_by, session_id, decided_at
    ) values (?, 'gate', 'pending_gate', 'gate_failed', 'failed', ?, 'system', 'candidate-gate', ?, ?)`
  ).run(row.id, reason, row.sessionId, nowMs)
  return true
}

/**
 * 初读运行失败（叫醒失败/图片读不到/超时）：CAS 置 gate_failed、清占用、留 decision(gate, failed)。
 * sessionId 给了就必须与库内一致；不一致或已被判走则 0 行，返回 false。
 */
export function failGateCandidate(
  database: DatabaseSync,
  input: Readonly<{ candidateId: string; reason: string; sessionId?: string }>,
  nowMs: number
): boolean {
  database.exec('begin immediate')
  try {
    const row = database.prepare(
      `select gate_session_id from we_media_candidate where id = ? and status = 'pending_gate'`
    ).get(input.candidateId) as { gate_session_id: string | null } | undefined
    if (row === undefined) {
      database.exec('commit')
      return false
    }
    if (input.sessionId !== undefined && row.gate_session_id !== input.sessionId) {
      database.exec('commit')
      return false
    }
    const done = failGateRow(database, { id: input.candidateId, sessionId: row.gate_session_id }, input.reason, nowMs)
    database.exec('commit')
    return done
  } catch (error) {
    rollback(database)
    throw error
  }
}

/**
 * 扫超时占用：pending_gate 且 gate_claimed_at 超过 timeoutMs：
 *  - 未到尝试上限 → 释放占用（清 gate_session_id/gate_claimed_at，记 gate_last_error='timeout'），
 *    保持 pending_gate 等重新入队再判，并追加 retry/gate-timeout-requeue decision 留痕；
 *  - 达到尝试上限 → gate_failed(timeout) + 清占用 + decision(gate, failed)。
 * 返回 { requeued, failed }，调用方据此重新入队初读作业。
 */
export function sweepTimedOutGates(database: DatabaseSync, timeoutMs: number, nowMs: number): GateTimeoutSweep {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id, gate_session_id, gate_attempts from we_media_candidate
        where status = 'pending_gate' and gate_claimed_at is not null and gate_claimed_at <= ?
        order by entered_at asc, id asc`
    ).all(nowMs - timeoutMs) as unknown as ReadonlyArray<{ id: string; gate_session_id: string | null; gate_attempts: number }>
    let requeued = 0
    let failed = 0
    for (const row of rows) {
      if (Number(row.gate_attempts) >= CANDIDATE_GATE_MAX_ATTEMPTS) {
        if (failGateRow(database, { id: row.id, sessionId: row.gate_session_id }, 'timeout', nowMs)) failed += 1
        continue
      }
      const changed = database.prepare(
        `update we_media_candidate
            set gate_session_id = null, gate_claimed_at = null, gate_last_error = 'timeout',
                gate_last_attempt_at = coalesce(gate_last_attempt_at, ?), updated_at = ?
          where id = ? and status = 'pending_gate' and gate_session_id is ? and gate_attempts = ?`
      ).run(nowMs, nowMs, row.id, row.gate_session_id, row.gate_attempts)
      if (Number(changed.changes) !== 1) continue
      database.prepare(
        `insert into we_media_candidate_decision (
          candidate_id, kind, from_status, to_status, outcome, reason,
          decided_by_kind, decided_by, decided_at
        ) values (?, 'retry', 'pending_gate', 'pending_gate', 'gate-timeout-requeue', 'timeout',
          'system', 'candidate-gate', ?)`
      ).run(row.id, nowMs)
      requeued += 1
    }
    database.exec('commit')
    return Object.freeze({ requeued, failed })
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 读候选当前状态与初读会话（read/decide 校验 gateSessionId 用）。 */
export function gateStateOf(
  database: DatabaseSync,
  candidateId: string
): Readonly<{ status: CandidateStatus; gateSessionId?: string }> | undefined {
  const row = database.prepare(
    `select status, gate_session_id from we_media_candidate where id = ?`
  ).get(candidateId) as { status: CandidateStatus; gate_session_id: string | null } | undefined
  if (row === undefined) return undefined
  return Object.freeze({
    status: row.status,
    ...(row.gate_session_id === null ? {} : { gateSessionId: row.gate_session_id })
  })
}
