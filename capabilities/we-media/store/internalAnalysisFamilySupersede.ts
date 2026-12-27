/**
 * §9.56 / #119 family 清理写入（候选初读事务与 picked 释放路径共用）：
 * - 新候选 accept 且真实入池（admitted/evicted，非 dropped）后，同池同 provider 同 family 的旧
 *   pooled/pending_gate 标 discarded + superseded_by + 固定 reason + system decision（不删记录、不改分/有效期/内容）。
 * - picked 旧同 family 候选不主动动；订单结束/回滚释放时若已有 entered_at 更新的同 family active 候选，
 *   旧候选直接 discarded（superseded_by=新），不回池。
 */
import type { DatabaseSync } from 'node:sqlite'

import {
  ANALYSIS_SERIES_SUPERSEDE_BY,
  ANALYSIS_SERIES_SUPERSEDE_REASON,
  resolveInternalAnalysisFamilyOf
} from '../candidates/internalAnalysisFamily'

type FamilyRow = Readonly<{
  id: string
  pool: string
  provider_id: string
  source_ref: string | null
}>

function familyOfRow(row: FamilyRow): string | undefined {
  return resolveInternalAnalysisFamilyOf({
    pool: row.pool, providerId: row.provider_id, sourceRef: row.source_ref
  })?.key
}

/** 在调用方事务内：新候选入池后清理同 family 旧候选（pooled/pending_gate）。返回清理条数。 */
export function applyInternalAnalysisFamilySupersede(
  database: DatabaseSync,
  input: Readonly<{ newId: string; pool: string; providerId: string; sourceRef: string | null; nowMs: number }>
): number {
  const newFamily = resolveInternalAnalysisFamilyOf({
    pool: input.pool, providerId: input.providerId, sourceRef: input.sourceRef
  })?.key
  if (newFamily === undefined) return 0
  const rows = database.prepare(
    `select id, pool, provider_id, source_ref
       from we_media_candidate
      where pool = ? and provider_id = ? and status in ('pooled', 'pending_gate') and id <> ?
      order by entered_at asc, id asc`
  ).all(input.pool, input.providerId, input.newId) as unknown as readonly FamilyRow[]
  let changed = 0
  for (const row of rows) {
    if (familyOfRow(row) !== newFamily) continue
    const statusRow = database.prepare('select status from we_media_candidate where id = ?').get(row.id) as { status: string } | undefined
    if (statusRow === undefined) continue
    const fromStatus = statusRow.status
    const result = database.prepare(
      `update we_media_candidate
          set status = 'discarded', superseded_by_candidate_id = ?, status_reason = ?, status_by = ?,
              status_at = ?, updated_at = ?, gate_session_id = null, gate_claimed_at = null
        where id = ? and status in ('pooled', 'pending_gate')`
    ).run(input.newId, ANALYSIS_SERIES_SUPERSEDE_REASON, ANALYSIS_SERIES_SUPERSEDE_BY, input.nowMs, input.nowMs, row.id)
    if (Number(result.changes) !== 1) continue
    database.prepare(
      `insert into we_media_candidate_decision (
         candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by,
         decided_at, related_candidate_id, relation
       ) values (?, 'discard', ?, 'discarded', 'superseded', ?, 'system', ?, ?, ?, 'superseded-by')`
    ).run(row.id, fromStatus, ANALYSIS_SERIES_SUPERSEDE_REASON, ANALYSIS_SERIES_SUPERSEDE_BY, input.nowMs, input.newId)
    changed += 1
  }
  return changed
}

/** 查找 entered_at 更新的同 family active（pooled/pending_gate）候选 id；没有返回 undefined。 */
export function newerActiveSameFamilyOf(
  database: DatabaseSync,
  row: Readonly<{ id: string; pool: string; provider_id: string; source_ref: string | null; entered_at: number }>
): string | undefined {
  const family = resolveInternalAnalysisFamilyOf({
    pool: row.pool, providerId: row.provider_id, sourceRef: row.source_ref
  })?.key
  if (family === undefined) return undefined
  const rows = database.prepare(
    `select id, pool, provider_id, source_ref
       from we_media_candidate
      where pool = ? and provider_id = ? and status in ('pooled', 'pending_gate') and id <> ? and entered_at > ?
      order by entered_at desc, id desc`
  ).all(row.pool, row.provider_id, row.id, row.entered_at) as unknown as readonly FamilyRow[]
  for (const candidate of rows) {
    if (familyOfRow(candidate) === family) return candidate.id
  }
  return undefined
}

/**
 * picked 释放路径（订单结束/回滚）先看同 family 更新 active 候选：有则旧 picked 直接 discarded + superseded_by，
 * 不回池；没有返回 false，由调用方按原 pooled/expired 规则处理。调用方需在事务内。
 */
export function releasePickedAsFamilySupersededIfNewer(
  database: DatabaseSync,
  row: Readonly<{ id: string; pool: string; provider_id: string; source_ref: string | null; entered_at: number }>,
  nowMs: number
): boolean {
  const newer = newerActiveSameFamilyOf(database, row)
  if (newer === undefined) return false
  const result = database.prepare(
    `update we_media_candidate
        set status = 'discarded', superseded_by_candidate_id = ?, status_reason = ?, status_by = ?,
            status_at = ?, updated_at = ?, picked_post_id = null, picked_by = null, picked_at = null,
            gate_session_id = null, gate_claimed_at = null
      where id = ? and status = 'picked'`
  ).run(newer, ANALYSIS_SERIES_SUPERSEDE_REASON, ANALYSIS_SERIES_SUPERSEDE_BY, nowMs, nowMs, row.id)
  if (Number(result.changes) !== 1) return false
  database.prepare(
    `insert into we_media_candidate_decision (
       candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by,
       decided_at, related_candidate_id, relation
     ) values (?, 'discard', 'picked', 'discarded', 'superseded', ?, 'system', ?, ?, ?, 'superseded-by')`
  ).run(row.id, ANALYSIS_SERIES_SUPERSEDE_REASON, ANALYSIS_SERIES_SUPERSEDE_BY, nowMs, newer)
  return true
}
