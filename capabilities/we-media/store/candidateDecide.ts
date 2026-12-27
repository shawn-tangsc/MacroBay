import type { DatabaseSync } from 'node:sqlite'

import type {
  CandidateCanWrite,
  CandidateDecidedByKind,
  CandidateScoreDims,
  CandidateTimelinessKind,
  CandidateStatus,
  CandidateValidityKind
} from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateSupersedeResult
} from '../contracts/candidateWrite'
import type { PostCandidateSourceHotTopicBoard } from '../contracts/candidateSourcePort'
import { CANDIDATE_SCORE_VERSION, parseTimingUntil, scoreTotalOf, validateScoreDims } from './candidateScore'
import { currentScoreOf } from './candidateScore'
import {
  admitCandidateToPool,
  POOL_CAP_DECIDED_BY,
  POOL_CAP_DROP_REASON,
  POOL_CAP_EVICT_REASON
} from './candidatePoolCap'
import {
  applyCandidateValidityPolicy,
  parseCandidateTimelinessKind,
  RELEASED_ACTUAL_WINDOW_MS
} from '../contracts/candidateValidityPolicy'
import { readDecisionRow, type DecisionRow } from './candidateDecisionRow'
import { applyInternalAnalysisFamilySupersede } from './internalAnalysisFamilySupersede'

export { readDecisionRow, type DecisionRow }

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

type GateDecisionRow = Readonly<{
  session_id: string | null
  outcome: string | null
  to_status: string | null
  relation: string | null
  related_candidate_id: string | null
}>

function latestGateDecisionOf(database: DatabaseSync, candidateId: string): GateDecisionRow | undefined {
  return database.prepare(
    `select session_id, outcome, to_status, relation, related_candidate_id
       from we_media_candidate_decision
      where candidate_id = ? and kind = 'gate'
      order by decided_at desc, id desc limit 1`
  ).get(candidateId) as GateDecisionRow | undefined
}

function invalidDecision(detail: string): CandidateDecideResult {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

function rollbackInvalid(database: DatabaseSync, detail: string): CandidateDecideResult {
  database.exec('rollback')
  return invalidDecision(detail)
}

function dedupeTargetInvalid(database: DatabaseSync, detail: string, currentStatus?: CandidateStatus): CandidateDecideResult {
  database.exec('rollback')
  return Object.freeze({
    ok: false,
    reason: 'dedupe-target-invalid',
    detail,
    ...(currentStatus === undefined ? {} : { currentStatus })
  })
}

/** 同一个旧条替换实现：decide accept+supersedesId 与清理 supersedeCandidate 共用（调用方负责事务）。 */
function applySupersedeRow(
  database: DatabaseSync,
  input: Readonly<{
    oldId: string
    canonicalId: string
    reason: string
    decidedByKind: CandidateDecidedByKind
    decidedBy: string
    sessionId?: string
    nowMs: number
  }>
): boolean {
  const changed = database.prepare(
    `update we_media_candidate
        set status = 'discarded', superseded_by_candidate_id = ?, status_reason = ?, status_by = ?,
            status_at = ?, updated_at = ?, gate_session_id = null, gate_claimed_at = null
      where id = ? and status = 'pooled' and can_write = 'writable'`
  ).run(input.canonicalId, input.reason, input.decidedBy, input.nowMs, input.nowMs, input.oldId)
  if (Number(changed.changes) !== 1) return false
  database.prepare(
    `insert into we_media_candidate_decision (
       candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by,
       session_id, decided_at, related_candidate_id, relation
     ) values (?, 'discard', 'pooled', 'discarded', 'superseded', ?, ?, ?, ?, ?, ?, 'superseded-by')`
  ).run(
    input.oldId, input.reason, input.decidedByKind, input.decidedBy,
    input.sessionId ?? null, input.nowMs, input.canonicalId
  )
  return true
}

/**
 * 巳蛇初判决定（CAS：只认 pending_gate 且会话匹配；同一事务内可带结构化去重）。
 * accept 必须 writable + 合法有效期；reject 必须 unwritable + none + 理由；failed 记 gate_failed。
 * duplicateOf 只许 reject（同一事实重复）；supersedesId 只许 accept（同事件新进展，替换同池旧 pooled 候选）；
 * 两者不得同给、不得自指、不得与 outcome 不配（§9.10.2）。
 */
export function decideCandidate(
  database: DatabaseSync,
  input: CandidateDecideInput & Readonly<{ hotBoard?: PostCandidateSourceHotTopicBoard }>,
  nowMs: number
): CandidateDecideResult {
  const sessionId = nonEmpty(input.sessionId)
  if (sessionId === undefined) return invalidDecision('sessionId')
  const reason = optionalText(input.reason)
  const duplicateOf = input.duplicateOf === undefined ? undefined : nonEmpty(input.duplicateOf)
  const supersedesId = input.supersedesId === undefined ? undefined : nonEmpty(input.supersedesId)
  if (input.duplicateOf !== undefined && duplicateOf === undefined) return invalidDecision('duplicateOf')
  if (input.supersedesId !== undefined && supersedesId === undefined) return invalidDecision('supersedesId')
  if (duplicateOf !== undefined && supersedesId !== undefined) return invalidDecision('dedupe-both')
  if (duplicateOf === input.candidateId || supersedesId === input.candidateId) return invalidDecision('dedupe-self')
  if (duplicateOf !== undefined && input.outcome !== 'reject') return invalidDecision('duplicateOf-outcome')
  if (supersedesId !== undefined && input.outcome !== 'accept') return invalidDecision('supersedesId-outcome')
  let scoreDims: CandidateScoreDims | undefined
  let timingUntil: number | undefined
  if (input.outcome === 'accept' || input.outcome === 'reject') {
    const validated = validateScoreDims(input.score)
    if (!validated.ok) return invalidDecision(validated.detail)
    scoreDims = validated.dims
    if (input.timingUntil !== undefined && input.timingUntil !== null) {
      if (typeof input.timingUntil !== 'number' || !Number.isFinite(input.timingUntil)) return invalidDecision('timingUntil')
      timingUntil = input.timingUntil
    }
  }
  let timelinessKind: CandidateTimelinessKind = 'standard'
  let timelinessAnchorAt: number | undefined
  let timelinessDeadline: number | undefined
  if (input.outcome === 'accept' || input.outcome === 'reject') {
    const parsedKind = parseCandidateTimelinessKind(input.timelinessKind)
    if (parsedKind === undefined) return invalidDecision('timelinessKind')
    timelinessKind = parsedKind
    if (timelinessKind === 'released-actual') {
      const anchor = parseTimingUntil(input.timelinessAnchorAt)
      if (anchor === undefined) return invalidDecision('timelinessAnchorAt')
      timelinessAnchorAt = anchor
      timelinessDeadline = anchor + RELEASED_ACTUAL_WINDOW_MS
    }
    if (input.outcome === 'accept' && timelinessKind === 'released-actual' && timelinessDeadline !== undefined) {
      timingUntil = Math.min(timingUntil ?? timelinessDeadline, timelinessDeadline)
    }
  }
  const relation: 'duplicate-of' | 'supersedes' | null =
    duplicateOf !== undefined ? 'duplicate-of' : supersedesId !== undefined ? 'supersedes' : null
  const relatedId = duplicateOf ?? supersedesId ?? null

  database.exec('begin immediate')
  try {
    const row = readDecisionRow(database, input.candidateId)
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if (row.status !== 'pending_gate') {
      const gate = latestGateDecisionOf(database, input.candidateId)
      if (gate === undefined || gate.session_id === null) {
        database.exec('commit')
        return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
      }
      if (gate.session_id !== sessionId) {
        database.exec('commit')
        return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: row.status })
      }
      const same = gate.outcome === input.outcome
        && (gate.relation ?? null) === relation
        && (gate.related_candidate_id ?? null) === relatedId
      database.exec('commit')
      if (!same) return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
      const status = gate.to_status === 'pooled' || gate.to_status === 'rejected'
        || gate.to_status === 'gate_failed' || gate.to_status === 'discarded'
        ? gate.to_status
        : undefined
      if (status === undefined) return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
      return Object.freeze({ ok: true, status, idempotent: true })
    }
    if (row.gate_session_id !== sessionId) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: row.status })
    }
    // §9.17 已公布数据实际值 3 小时硬上限：超窗口的 accept 不改状态、不耗会话（仍 pending_gate）。
    if (input.outcome === 'accept' && timelinessKind === 'released-actual'
      && timelinessDeadline !== undefined && nowMs >= timelinessDeadline) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'timeliness-expired', detail: 'released-actual-window-passed' })
    }

    const hasPriorGate = database.prepare(
      "select 1 as found from we_media_candidate_decision where candidate_id = ? and kind = 'gate' limit 1"
    ).get(input.candidateId) !== undefined
    const firstGateDecision = input.outcome === 'accept' && !hasPriorGate

    let target: 'pooled' | 'rejected' | 'gate_failed' | 'discarded'
    let canWrite: CandidateCanWrite
    let validityKind: CandidateValidityKind
    let validityHours: number | undefined
    let validUntil: number | undefined
    let judgedAt: number | undefined = nowMs
    let statusReason: string | undefined = reason
    let validityReason: string | undefined = reason

    if (input.outcome === 'accept') {
      if (input.canWrite !== 'writable') return rollbackInvalid(database, 'canWrite')
      if (timelinessKind === 'released-actual' && timelinessDeadline !== undefined) {
        // §9.17：实际值类 accept 归一为「公布+3h 到期」，AI 给的更晚窗口一律压到 deadline。
        validityKind = 'until_next_release'
        validUntil = timelinessDeadline
      } else {
        // §9.48.1：普通/观点/X 帖/热点 12h、政策财报 7d、内部分析观点按各自窗口（豁免）；硬截断在唯一模块。
        const validity = applyCandidateValidityPolicy({
          pool: row.pool,
          providerId: row.provider_id,
          sourceRef: row.source_ref,
          timelinessKind,
          eventAt: row.event_at,
          sourcePublishedAt: row.source_published_at,
          nowMs,
          validityKind: input.validityKind,
          validityHours: input.validityHours,
          validUntil: input.validUntil,
          ...(timingUntil === undefined ? {} : { timingUntil })
        })
        if (!validity.ok) {
          if (validity.reason === 'invalid-shape') return rollbackInvalid(database, validity.detail)
          database.exec('commit')
          return Object.freeze({ ok: false, reason: 'timeliness-expired', detail: validity.detail })
        }
        validityKind = validity.validityKind
        validityHours = validity.validityHours
        validUntil = validity.validUntil
        if (validity.timingUntil !== undefined) timingUntil = validity.timingUntil
      }
      target = 'pooled'
      canWrite = 'writable'
    } else if (input.outcome === 'reject') {
      if (input.canWrite !== 'unwritable') return rollbackInvalid(database, 'canWrite')
      if (input.validityKind !== 'none') return rollbackInvalid(database, 'validityKind')
      if (input.validUntil !== undefined && input.validUntil !== null) return rollbackInvalid(database, 'validUntil-none')
      if (reason === undefined) return rollbackInvalid(database, 'reason')
      target = 'rejected'
      canWrite = 'unwritable'
      validityKind = 'none'
    } else if (input.outcome === 'failed') {
      if (reason === undefined) return rollbackInvalid(database, 'reason')
      target = 'gate_failed'
      canWrite = 'writable'
      validityKind = 'none'
      judgedAt = undefined
      validityReason = undefined
      validityHours = undefined
      validUntil = undefined
    } else {
      return rollbackInvalid(database, 'outcome')
    }

    if (duplicateOf !== undefined) {
      const targetRow = readDecisionRow(database, duplicateOf)
      if (targetRow === undefined) return dedupeTargetInvalid(database, `duplicateOf:${duplicateOf}:not-found`)
      if (targetRow.pool !== row.pool) return dedupeTargetInvalid(database, `duplicateOf:${duplicateOf}:different-pool`)
      if (!['pooled', 'picked', 'used', 'expired'].includes(targetRow.status)) {
        return dedupeTargetInvalid(database, `duplicateOf:${duplicateOf}:status-${targetRow.status}`)
      }
    }
    if (supersedesId !== undefined) {
      const targetRow = readDecisionRow(database, supersedesId)
      if (targetRow === undefined) return dedupeTargetInvalid(database, `supersedesId:${supersedesId}:not-found`)
      if (targetRow.pool !== row.pool) return dedupeTargetInvalid(database, `supersedesId:${supersedesId}:different-pool`)
      if (
        targetRow.status !== 'pooled' || targetRow.can_write !== 'writable'
        || (targetRow.valid_until !== null && targetRow.valid_until <= nowMs)
      ) return dedupeTargetInvalid(database, `supersedesId:${supersedesId}:not-pooled-writable`)
    }

    // §9.20 / §9.45.5：先按现有池准入（旧条仍占名额），新观点被 dropped 时旧条不动；
    // 准入成功后才替换旧条，且由旧条释放名额、不挤出别人。
    let poolAdmission: 'admitted' | 'evicted' | 'dropped' | undefined
    let evictedId: string | undefined
    if (input.outcome === 'accept' && scoreDims !== undefined) {
      const candidateScore = scoreTotalOf(scoreDims)
      const newScore = currentScoreOf({
        content_hash: row.content_hash,
        score_content_hash: row.content_hash,
        score_version: CANDIDATE_SCORE_VERSION,
        score_total: candidateScore,
        score_audience: scoreDims.audience,
        score_hook: scoreDims.hook,
        score_wallet: scoreDims.wallet,
        score_timing: scoreDims.timing,
        score_source: scoreDims.source,
        score_writable: scoreDims.writable,
        score_timing_until: timingUntil ?? null,
        valid_until: validUntil ?? null,
        validity_kind: validityKind,
        validity_hours: validityHours ?? null,
        judged_at: judgedAt ?? null,
        event_at: row.event_at,
        source_published_at: row.source_published_at,
        source_ref: row.source_ref
      }, nowMs, input.hotBoard)
      const admission = admitCandidateToPool(database, {
        pool: row.pool as 'material' | 'view',
        candidateId: input.candidateId,
        newScore: newScore ?? {
          total: candidateScore, dims: scoreDims, timingBase: scoreDims.timing,
          timingUntil: timingUntil ?? validUntil ?? null, timingState: 'static'
        },
        nowMs,
        ...(input.hotBoard === undefined ? {} : { context: { hotBoard: input.hotBoard } })
      })
      if (admission.admission === 'dropped') {
        poolAdmission = 'dropped'
        target = 'discarded'
        statusReason = POOL_CAP_DROP_REASON
      } else if (supersedesId !== undefined) {
        // 同分析师同题材替换：旧条离池正好腾出名额，不再把别人挤出；对外记作 admitted。
        poolAdmission = 'admitted'
      } else {
        poolAdmission = admission.admission
        evictedId = admission.evictedId
      }
    }
    const replacesOld = input.outcome === 'accept' && supersedesId !== undefined && poolAdmission !== 'dropped'

    const scoreSet = scoreDims === undefined
      ? ''
      : `, score_total = ?, score_audience = ?, score_hook = ?, score_wallet = ?, score_timing = ?,
         score_timing_until = ?, score_source = ?, score_writable = ?, scored_at = ?, score_content_hash = ?,
         score_version = ?, score_origin = 'gate', timeliness_kind = ?, timeliness_anchor_at = ?`
    const changed = database.prepare(
      `update we_media_candidate
          set status = ?, can_write = ?, validity_kind = ?, validity_hours = ?, valid_until = ?,
              status_reason = ?, validity_reason = ?, status_by = ?, status_at = ?, judged_at = ?,
              gate_session_id = null, gate_claimed_at = null, updated_at = ?,
              duplicate_of_candidate_id = ?, supersedes_candidate_id = ?${scoreSet}
        where id = ? and status = 'pending_gate' and gate_session_id = ?`
    ).run(
      target, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      statusReason ?? null, validityReason ?? null, input.decidedBy ?? 'zodiac-snake', nowMs, judgedAt ?? null,
      nowMs, duplicateOf ?? null, replacesOld ? supersedesId! : null,
      ...(scoreDims === undefined
        ? []
        : [
            scoreTotalOf(scoreDims),
            scoreDims.audience, scoreDims.hook, scoreDims.wallet, scoreDims.timing,
            timingUntil ?? null, scoreDims.source, scoreDims.writable, nowMs, row.content_hash, CANDIDATE_SCORE_VERSION
            , timelinessKind, timelinessAnchorAt ?? null
          ]),
      input.candidateId, sessionId
    )
    if (Number(changed.changes) !== 1) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'conflict' })
    }
    if (replacesOld) {
      const replaced = applySupersedeRow(database, {
        oldId: supersedesId!,
        canonicalId: input.candidateId,
        reason: `被同事件新进展替换（${input.candidateId}）`,
        decidedByKind: 'agent',
        decidedBy: input.decidedBy ?? 'zodiac-snake',
        sessionId,
        nowMs
      })
      if (!replaced) return dedupeTargetInvalid(database, `supersedesId:${supersedesId!}:not-pooled-writable`, 'pending_gate')
    }
    if (evictedId !== undefined) {
      const evicted = database.prepare(
        `update we_media_candidate
            set status = 'discarded', status_reason = ?, status_by = ?, status_at = ?, updated_at = ?,
                gate_session_id = null, gate_claimed_at = null
          where id = ? and status = 'pooled' and can_write = 'writable'`
      ).run(POOL_CAP_EVICT_REASON, POOL_CAP_DECIDED_BY, nowMs, nowMs, evictedId)
      if (Number(evicted.changes) !== 1) {
        database.exec('rollback')
        return Object.freeze({ ok: false, reason: 'conflict' })
      }
      database.prepare(
        `insert into we_media_candidate_decision (
           candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by,
           decided_at, related_candidate_id
         ) values (?, 'discard', 'pooled', 'discarded', 'pool-cap-evicted', ?, 'system', ?, ?, ?)`
      ).run(evictedId, POOL_CAP_EVICT_REASON, POOL_CAP_DECIDED_BY, nowMs, input.candidateId)
    }
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, can_write, validity_kind, validity_hours, valid_until,
        reason, decided_by_kind, decided_by, session_id, decided_at, related_candidate_id, relation,
        score_total, score_dims_json, score_timing_until, timeliness_kind, timeliness_anchor_at
      ) values (?, 'gate', 'pending_gate', ?, ?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      input.candidateId, target, input.outcome, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      reason ?? null, input.decidedBy ?? 'zodiac-snake', sessionId, nowMs, relatedId, relation,
      scoreDims === undefined ? null : scoreTotalOf(scoreDims),
      scoreDims === undefined ? null : JSON.stringify(scoreDims),
      scoreDims === undefined ? null : timingUntil ?? null,
      scoreDims === undefined ? null : timelinessKind,
      scoreDims === undefined ? null : timelinessAnchorAt ?? null
    )
    if (poolAdmission === 'dropped') {
      database.prepare(
        `insert into we_media_candidate_decision (
           candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by,
           session_id, decided_at
         ) values (?, 'discard', 'pending_gate', 'discarded', 'pool-cap-dropped', ?, 'system', ?, ?, ?)`
      ).run(input.candidateId, POOL_CAP_DROP_REASON, POOL_CAP_DECIDED_BY, sessionId, nowMs)
    }
    // §9.56/#119：accept 且真实入池（admitted/evicted，非 dropped）后，同事务清理同 family 旧 pooled/pending_gate。
    if (input.outcome === 'accept' && target === 'pooled' && poolAdmission !== undefined && poolAdmission !== 'dropped') {
      applyInternalAnalysisFamilySupersede(database, {
        newId: input.candidateId, pool: row.pool, providerId: row.provider_id,
        sourceRef: row.source_ref, nowMs
      })
    }
    database.exec('commit')
    return Object.freeze({
      ok: true,
      status: target,
      ...(poolAdmission === undefined ? {} : { poolAdmission }),
      ...(firstGateDecision ? { firstGateDecision: true } : {})
    })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

/**
 * 现有池重复清理写口（§9.10.5，一次性脚本/内部用）：只接受旧条 pooled+writable、同池、
 * 目标存在且为 pooled+writable / picked / used；旧条 discarded + superseded_by + reason + decision 留痕；不删记录。
 */
export function supersedeCandidate(
  database: DatabaseSync,
  input: Readonly<{ oldId: string; canonicalId: string; reason: string; actor?: string; now?: number }>
): CandidateSupersedeResult {
  const oldId = nonEmpty(input.oldId)
  const canonicalId = nonEmpty(input.canonicalId)
  const reason = nonEmpty(input.reason)
  if (oldId === undefined || canonicalId === undefined || reason === undefined) {
    return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'oldId/canonicalId/reason' })
  }
  if (oldId === canonicalId) return Object.freeze({ ok: false, reason: 'dedupe-target-invalid', detail: 'self' })
  const nowMs = typeof input.now === 'number' && Number.isFinite(input.now) ? input.now : Date.now()
  database.exec('begin immediate')
  try {
    const oldRow = readDecisionRow(database, oldId)
    if (oldRow === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found', detail: oldId })
    }
    const canonical = readDecisionRow(database, canonicalId)
    if (canonical === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'dedupe-target-invalid', detail: canonicalId })
    }
    if (
      oldRow.pool !== canonical.pool || oldRow.status !== 'pooled' || oldRow.can_write !== 'writable'
      || !(
        (canonical.status === 'pooled' && canonical.can_write === 'writable')
        || canonical.status === 'picked' || canonical.status === 'used'
      )
    ) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'dedupe-target-invalid', detail: `${oldId}->${canonicalId}` })
    }
    const ok = applySupersedeRow(database, {
      oldId,
      canonicalId,
      reason,
      decidedByKind: 'system',
      decidedBy: input.actor ?? 'dedupe-cleanup',
      nowMs
    })
    if (!ok) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'conflict', detail: oldId })
    }
    database.exec('commit')
    return Object.freeze({ ok: true, oldId, canonicalId })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
