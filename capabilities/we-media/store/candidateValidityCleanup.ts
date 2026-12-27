/**
 * §9.48.2/#110 旧池有效期政策清理 helper（一次性脚本与 picked 释放共用；不新增 job/表/列）。
 *
 * 只处理 pooled 中超过新上限的普通/政策旧行：已超任何类别上限（anchor+7d<=now）→ expired；
 * 其余回 pending_gate 按新口径重判（清旧有效期/时效/旧分/judged_at，内容与 content_hash 不变，
 * 留 system recheck 决策）。内部分析观点与 released-actual 不处理。picked 不主动扫，等释放路径处理。
 */
import type { DatabaseSync } from 'node:sqlite'

import {
  CANDIDATE_VALIDITY_POLICY_DECIDED_BY,
  CANDIDATE_VALIDITY_POLICY_REASONS,
  candidateValidityBeyondAnyCapOf,
  candidateValidityExceedsPolicyOf
} from '../contracts/candidateValidityPolicy'
import { isInternalAnalysisGateCandidate } from '../candidates/candidatePriority'

export type ValidityCleanupRow = Readonly<{
  id: string
  status: string
  pool: string
  provider_id: string
  source_ref: string | null
  event_at: number | null
  source_published_at: number | null
  validity_kind: string
  validity_hours: number | null
  valid_until: number | null
  timeliness_kind: string | null
}>

export type ValidityCleanupPlan = Readonly<{
  scanned: number
  expired: readonly string[]
  requeued: readonly string[]
}>

export type ValidityCleanupResult = Readonly<{
  scanned: number
  expired: number
  requeued: number
  expiredIds: readonly string[]
  requeuedIds: readonly string[]
}>

const CANDIDATE_COLUMNS = `id, status, pool, provider_id, source_ref, event_at, source_published_at,
  validity_kind, validity_hours, valid_until, timeliness_kind`

function rowIsExempt(row: ValidityCleanupRow): boolean {
  return row.timeliness_kind === 'released-actual'
    || isInternalAnalysisGateCandidate({ pool: row.pool, providerId: row.provider_id, sourceRef: row.source_ref })
}

function exceedsPolicy(row: ValidityCleanupRow, nowMs: number): boolean {
  if (rowIsExempt(row)) return false
  return candidateValidityExceedsPolicyOf({
    pool: row.pool,
    providerId: row.provider_id,
    sourceRef: row.source_ref,
    timelinessKind: row.timeliness_kind,
    eventAt: row.event_at,
    sourcePublishedAt: row.source_published_at,
    validityKind: row.validity_kind,
    validityHours: row.validity_hours,
    validUntil: row.valid_until,
    nowMs
  })
}

/** 只读计划（脚本/测试先看清单；不改库）。 */
export function candidateValidityCleanupPlan(database: DatabaseSync, nowMs: number): ValidityCleanupPlan {
  const rows = database.prepare(
    `select ${CANDIDATE_COLUMNS} from we_media_candidate where status = 'pooled' order by entered_at asc, id asc`
  ).all() as unknown as readonly ValidityCleanupRow[]
  const expired: string[] = []
  const requeued: string[] = []
  let scanned = 0
  for (const row of rows) {
    scanned += 1
    if (!exceedsPolicy(row, nowMs)) continue
    if (candidateValidityBeyondAnyCapOf({ eventAt: row.event_at, sourcePublishedAt: row.source_published_at, nowMs })) {
      expired.push(row.id)
    } else {
      requeued.push(row.id)
    }
  }
  return Object.freeze({
    scanned,
    expired: Object.freeze(expired),
    requeued: Object.freeze(requeued)
  })
}

/** 在调用方事务内把一个候选置为 expired 并留 system expire 决策（reason=validity-policy-expired）。 */
export function expireCandidateForValidityPolicy(
  database: DatabaseSync,
  input: Readonly<{ id: string; fromStatus: 'pooled' | 'picked'; nowMs: number }>
): boolean {
  const changed = database.prepare(
    `update we_media_candidate
        set status = 'expired', expired_at = coalesce(expired_at, ?), status_at = ?, updated_at = ?,
            picked_post_id = case when ? = 'picked' then null else picked_post_id end,
            picked_by = case when ? = 'picked' then null else picked_by end,
            picked_at = case when ? = 'picked' then null else picked_at end,
            gate_session_id = null, gate_claimed_at = null
      where id = ? and status = ?`
  ).run(input.nowMs, input.nowMs, input.nowMs, input.fromStatus, input.fromStatus, input.fromStatus, input.id, input.fromStatus)
  if (Number(changed.changes) !== 1) return false
  database.prepare(
    `insert into we_media_candidate_decision (
      candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
    ) values (?, 'expire', ?, 'expired', 'expired', ?, 'system', ?, ?)`
  ).run(input.id, input.fromStatus, CANDIDATE_VALIDITY_POLICY_REASONS.expired, CANDIDATE_VALIDITY_POLICY_DECIDED_BY, input.nowMs)
  return true
}

/** 在调用方事务内把一个候选放回 pending_gate（清旧有效期/时效/旧分/judged_at；内容与 hash 不变）。 */
export function requeueCandidateForValidityPolicy(
  database: DatabaseSync,
  input: Readonly<{ id: string; fromStatus: 'pooled' | 'picked'; nowMs: number }>
): boolean {
  const changed = database.prepare(
    `update we_media_candidate
        set status = 'pending_gate', status_reason = null, status_by = null, status_at = null,
            can_write = 'writable', validity_kind = 'none', validity_hours = null, valid_until = null,
            validity_reason = null, judged_at = null, expired_at = null,
            gate_session_id = null, gate_claimed_at = null, gate_attempts = 0,
            gate_last_error = null, gate_last_attempt_at = null,
            picked_post_id = case when ? = 'picked' then null else picked_post_id end,
            picked_by = case when ? = 'picked' then null else picked_by end,
            picked_at = case when ? = 'picked' then null else picked_at end,
            score_total = null, score_audience = null, score_hook = null, score_wallet = null,
            score_timing = null, score_timing_until = null, score_source = null, score_writable = null,
            scored_at = null, score_content_hash = null, score_version = null, score_origin = null,
            timeliness_kind = null, timeliness_anchor_at = null, timeliness_reviewed_at = null,
            updated_at = ?
      where id = ? and status = ?`
  ).run(input.fromStatus, input.fromStatus, input.fromStatus, input.nowMs, input.id, input.fromStatus)
  if (Number(changed.changes) !== 1) return false
  database.prepare(
    `insert into we_media_candidate_decision (
      candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
    ) values (?, 'recheck', ?, 'pending_gate', ?, ?, 'system', ?, ?)`
  ).run(
    input.id, input.fromStatus, CANDIDATE_VALIDITY_POLICY_REASONS.reeval,
    CANDIDATE_VALIDITY_POLICY_REASONS.reeval, CANDIDATE_VALIDITY_POLICY_DECIDED_BY, input.nowMs
  )
  return true
}

/**
 * 一次性清理写入口（幂等）：只把当前仍 pooled 且超新上限的旧行按 plan 处理；
 * 重复执行时已 requeued/expired 的行不再命中，返回 0 变更。
 */
export function reevaluateCandidatesByValidityPolicy(database: DatabaseSync, nowMs: number): ValidityCleanupResult {
  const plan = candidateValidityCleanupPlan(database, nowMs)
  const expiredIds: string[] = []
  const requeuedIds: string[] = []
  database.exec('begin immediate')
  try {
    for (const id of plan.expired) {
      if (expireCandidateForValidityPolicy(database, { id, fromStatus: 'pooled', nowMs })) expiredIds.push(id)
    }
    for (const id of plan.requeued) {
      if (requeueCandidateForValidityPolicy(database, { id, fromStatus: 'pooled', nowMs })) requeuedIds.push(id)
    }
    database.exec('commit')
  } catch (error) {
    try { database.exec('rollback') } catch { /* ignore */ }
    throw error
  }
  return Object.freeze({
    scanned: plan.scanned,
    expired: expiredIds.length,
    requeued: requeuedIds.length,
    expiredIds: Object.freeze(expiredIds),
    requeuedIds: Object.freeze(requeuedIds)
  })
}

/** 给 picked 释放路径用：按已查到的行判断是不是豁免/已超任何上限；返回分类不写库。 */
export function validityPolicyOfCleanupRow(row: Readonly<{
  pool: string
  provider_id: string
  source_ref: string | null
  event_at: number | null
  source_published_at: number | null
  validity_kind: string
  validity_hours: number | null
  valid_until: number | null
  timeliness_kind: string | null
}>, nowMs: number): Readonly<{ exempt: boolean; exceeds: boolean; beyondAnyCap: boolean }> {
  const cleanupRow: ValidityCleanupRow = {
    id: '', status: 'picked', pool: row.pool, provider_id: row.provider_id, source_ref: row.source_ref,
    event_at: row.event_at, source_published_at: row.source_published_at,
    validity_kind: row.validity_kind, validity_hours: row.validity_hours,
    valid_until: row.valid_until, timeliness_kind: row.timeliness_kind
  }
  return Object.freeze({
    exempt: rowIsExempt(cleanupRow),
    exceeds: exceedsPolicy(cleanupRow, nowMs),
    beyondAnyCap: candidateValidityBeyondAnyCapOf({
      eventAt: row.event_at, sourcePublishedAt: row.source_published_at, nowMs
    })
  })
}
