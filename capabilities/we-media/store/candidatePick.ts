import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateSourceKind } from '../contracts/candidate'
import {
  expireCandidateForValidityPolicy,
  requeueCandidateForValidityPolicy,
  validityPolicyOfCleanupRow
} from './candidateValidityCleanup'
import { releasePickedAsFamilySupersededIfNewer } from './internalAnalysisFamilySupersede'

export type CandidatePickRole = 'primary' | 'supplementary' | 'view'

export type PickedCandidateSource = Readonly<{
  id: string
  role: CandidatePickRole
  pool: CandidatePool
  title?: string
  text: string
  url?: string
  sourceKind: CandidateSourceKind
  sourceRef?: string
  sourceLabel?: string
  providerLabel?: string
  sourcePublishedAt?: number
  userRequest?: string
}>

function rollback(database: DatabaseSync): void {
  try {
    database.exec('rollback')
  } catch {
    // 事务已结束时忽略；错误仍由调用方上抛。
  }
}

/** 起单成功（onStart 拿到单号后）：把这一单挑中的候选关联到 picked_post_id（幂等）。 */
export function attachPickedPost(database: DatabaseSync, postId: string, candidateIds: readonly string[], nowMs: number): number {
  database.exec('begin immediate')
  try {
    const update = database.prepare(
      `update we_media_candidate set picked_post_id = ?, updated_at = ?
        where id = ? and status = 'picked' and (picked_post_id is null or picked_post_id = ?)`
    )
    let changed = 0
    for (const id of candidateIds) {
      const result = update.run(postId, nowMs, id, postId)
      changed += Number(result.changes)
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 成帖（发布成功 hook）：picked_post_id 指向这一单的候选 → used + used_at + decision(used, system)。 */
export function markCandidatesUsedByPost(
  database: DatabaseSync,
  postId: string,
  nowMs: number,
  decisionOf: Readonly<{ outcome?: string; decidedBy?: string }> = {}
): number {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id from we_media_candidate where status = 'picked' and picked_post_id = ?`
    ).all(postId) as unknown as ReadonlyArray<{ id: string }>
    const update = database.prepare(
      `update we_media_candidate
          set status = 'used', used_at = coalesce(used_at, ?), status_at = ?, updated_at = ?
        where id = ? and status = 'picked'`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'used', 'picked', 'used', ?, 'system', ?, ?)`
    )
    const outcome = decisionOf.outcome ?? 'used'
    const decidedBy = decisionOf.decidedBy ?? 'post-published'
    let changed = 0
    for (const row of rows) {
      const result = update.run(nowMs, nowMs, nowMs, row.id)
      if (Number(result.changes) !== 1) continue
      decision.run(row.id, outcome, decidedBy, nowMs)
      changed += 1
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/**
 * 成帖前结束（失败/驳回/取消）：这一单挑中的候选按当前时间回 pooled（未过期）或 expired（已过期）；
 * 已成帖（used）或已不在 picked 的候选不动；不删记录。
 */
export function releasePickedCandidatesByPost(database: DatabaseSync, postId: string, nowMs: number): number {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id, valid_until, validity_kind, validity_hours, pool, provider_id, source_ref, entered_at,
              event_at, source_published_at, timeliness_kind
         from we_media_candidate where status = 'picked' and picked_post_id = ?`
    ).all(postId) as unknown as ReadonlyArray<{
      id: string
      valid_until: number | null
      validity_kind: string
      validity_hours: number | null
      pool: string
      provider_id: string
      source_ref: string | null
      entered_at: number
      event_at: number | null
      source_published_at: number | null
      timeliness_kind: string | null
    }>
    const toPooled = database.prepare(
      `update we_media_candidate
          set status = 'pooled', picked_post_id = null, picked_by = null, picked_at = null, updated_at = ?
        where id = ? and status = 'picked'`
    )
    const toExpired = database.prepare(
      `update we_media_candidate
          set status = 'expired', expired_at = coalesce(expired_at, ?), status_at = ?, updated_at = ?,
              picked_post_id = null, picked_by = null, picked_at = null
        where id = ? and status = 'picked'`
    )
    const unassign = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'unassign', 'picked', 'pooled', 'unassign', 'system', 'run-ended', ?)`
    )
    const expire = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'expire', 'picked', 'expired', 'expired', 'system', 'run-ended-expired', ?)`
    )
    let changed = 0
    for (const row of rows) {
      if (releasePickedAsFamilySupersededIfNewer(database, row, nowMs)) { changed += 1; continue }
      const policy = validityPolicyOfCleanupRow(row, nowMs)
      if (policy.exceeds) {
        const done = policy.beyondAnyCap
          ? expireCandidateForValidityPolicy(database, { id: row.id, fromStatus: 'picked', nowMs })
          : requeueCandidateForValidityPolicy(database, { id: row.id, fromStatus: 'picked', nowMs })
        if (done) changed += 1
        continue
      }
      if (row.valid_until !== null && row.valid_until <= nowMs) {
        const result = toExpired.run(nowMs, nowMs, nowMs, row.id)
        if (Number(result.changes) !== 1) continue
        expire.run(row.id, nowMs)
      } else {
        const result = toPooled.run(nowMs, row.id)
        if (Number(result.changes) !== 1) continue
        unassign.run(row.id, nowMs)
      }
      changed += 1
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}

/** 起单失败补偿：本次选中的候选回 pooled（清 picked_post_id/decision unassign）。 */
export function rollbackPick(database: DatabaseSync, input: Readonly<{ candidateIds: readonly string[] }>, nowMs: number): number {
  database.exec('begin immediate')
  try {
    const update = database.prepare(
      `update we_media_candidate
          set status = 'pooled', picked_post_id = null, picked_by = null, picked_at = null, updated_at = ?
        where id = ? and status = 'picked' and picked_post_id is null`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'unassign', 'picked', 'pooled', 'unassign', 'system', 'start-failed', ?)`
    )
    const rowsStmt = database.prepare(
      `select id, valid_until, validity_kind, validity_hours, pool, provider_id, source_ref, entered_at,
              event_at, source_published_at, timeliness_kind
         from we_media_candidate where id = ? and status = 'picked' and picked_post_id is null`
    )
    let changed = 0
    for (const id of input.candidateIds) {
      const row = rowsStmt.get(id) as Readonly<{
        id: string
        valid_until: number | null
        validity_kind: string
        validity_hours: number | null
        pool: string
        provider_id: string
        source_ref: string | null
        entered_at: number
        event_at: number | null
        source_published_at: number | null
        timeliness_kind: string | null
      }> | undefined
      if (row === undefined) continue
      if (releasePickedAsFamilySupersededIfNewer(database, row, nowMs)) { changed += 1; continue }
      const policy = validityPolicyOfCleanupRow(row, nowMs)
      if (policy.exceeds) {
        const done = policy.beyondAnyCap
          ? expireCandidateForValidityPolicy(database, { id: row.id, fromStatus: 'picked', nowMs })
          : requeueCandidateForValidityPolicy(database, { id: row.id, fromStatus: 'picked', nowMs })
        if (done) changed += 1
        continue
      }
      const result = update.run(nowMs, id)
      if (Number(result.changes) !== 1) continue
      decision.run(id, nowMs)
      changed += 1
    }
    database.exec('commit')
    return changed
  } catch (error) {
    rollback(database)
    throw error
  }
}
