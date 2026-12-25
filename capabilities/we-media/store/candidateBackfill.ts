import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool, CandidateScoreDims } from '../contracts/candidate'
import { CANDIDATE_SCORE_VERSION, isScoreFresh, parseTimingUntil, scoreTotalOf, validateScoreDims } from './candidateScore'
import { candidateVisibleSql } from './candidateVisible'

export const CANDIDATE_SCORE_BATCH_TTL_MS = 30 * 60_000
export const CANDIDATE_SCORE_BATCH_MAX_ITEMS = 5
export const CANDIDATE_SCORE_BATCH_MAX_CHARS = 6_000

export type ScoreBatchCandidate = Readonly<{
  candidateId: string
  contentHash: string
}>

export type PendingScoreCandidate = Readonly<{
  id: string
  pool: CandidatePool
  text: string
  title?: string
  url?: string
  sourceLabel?: string
  contentHash: string
  enteredAt: number
  validUntil?: number
}>

export type ActiveScoreBatch = Readonly<{
  batchId: string
  items: readonly ScoreBatchCandidate[]
  createdAt: number
  expiresAt: number
}>

export type ScoreBatchResult =
  | Readonly<{ ok: true; batchId: string; scored: number }>
  | Readonly<{
      ok: false
      reason:
        | 'invalid-shape'
        | 'batch-missing'
        | 'batch-used'
        | 'batch-expired'
        | 'scores-mismatch'
        | 'content-changed'
        | 'status-changed'
        | 'score-already-fresh'
      detail?: string
      batchId?: string
    }>

/**
 * 待补评/重评集合（§9.19 + 产品复核）：可见集合里的 pooled（可写未过期）与 picked（正在使用）
 * 都重评；picked 不按 valid_until 过滤，重评只写分数字段、保持 picked/占用不变。
 */
const unscoredWhere = (alias: string): string => `
  ${candidateVisibleSql(alias)} and ${alias}.can_write = 'writable'
  and (length(trim(${alias}.text)) > 0 or (${alias}.url is not null and trim(${alias}.url) <> ''))
  and (${alias}.score_total is null or ${alias}.score_content_hash is null
       or ${alias}.score_content_hash != ${alias}.content_hash
       or ${alias}.score_version is null or ${alias}.score_version != ${CANDIDATE_SCORE_VERSION})
`

export function pendingScoreCandidates(
  database: DatabaseSync,
  nowMs: number,
  limit = CANDIDATE_SCORE_BATCH_MAX_ITEMS,
  maxChars = CANDIDATE_SCORE_BATCH_MAX_CHARS
): readonly PendingScoreCandidate[] {
  const rows = database.prepare(
    `select c.id, c.pool, c.text, c.title, c.url, c.source_label, c.content_hash, c.entered_at, c.valid_until
       from we_media_candidate c
      where ${unscoredWhere('c')}
      order by c.entered_at asc, c.id asc`
  ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
  const selected: PendingScoreCandidate[] = []
  let chars = 0
  for (const raw of rows) {
    if (selected.length >= limit) break
    const text = String(raw.text ?? '')
    if (selected.length > 0 && chars + text.length > maxChars) break
    selected.push(Object.freeze({
      id: String(raw.id),
      pool: String(raw.pool) as CandidatePool,
      text,
      ...(typeof raw.title === 'string' && raw.title !== '' ? { title: raw.title } : {}),
      ...(typeof raw.url === 'string' && raw.url !== '' ? { url: raw.url } : {}),
      ...(typeof raw.source_label === 'string' && raw.source_label !== '' ? { sourceLabel: raw.source_label } : {}),
      contentHash: String(raw.content_hash),
      enteredAt: Number(raw.entered_at),
      ...(raw.valid_until === null || raw.valid_until === undefined ? {} : { validUntil: Number(raw.valid_until) })
    }))
    chars += text.length
  }
  return Object.freeze(selected)
}

export function hasUnscoredCandidates(database: DatabaseSync, nowMs: number): boolean {
  return database.prepare(`select 1 as hit from we_media_candidate c where ${unscoredWhere('c')} limit 1`).get(nowMs) !== undefined
}

function parseBatchItems(raw: unknown): readonly ScoreBatchCandidate[] | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined
    const items: ScoreBatchCandidate[] = []
    for (const entry of parsed) {
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return undefined
      const record = entry as Record<string, unknown>
      if (typeof record.candidateId !== 'string' || record.candidateId === ''
        || typeof record.contentHash !== 'string' || record.contentHash === '') return undefined
      items.push(Object.freeze({ candidateId: record.candidateId, contentHash: record.contentHash }))
    }
    return items
  } catch {
    return undefined
  }
}

/** 当前未用未过期批次（有则 job no-op，等巳蛇交分）。 */
export function activeScoreBatch(database: DatabaseSync, nowMs: number): ActiveScoreBatch | undefined {
  const raw = database.prepare(
    `select batch_id, items_json, created_at, expires_at from we_media_candidate_score_batch
      where used_at is null and expires_at > ? order by created_at asc, batch_id asc limit 1`
  ).get(nowMs) as Readonly<{ batch_id: string; items_json: string; created_at: number; expires_at: number }> | undefined
  if (raw === undefined) return undefined
  const items = parseBatchItems(raw.items_json)
  if (items === undefined) return undefined
  return Object.freeze({ batchId: raw.batch_id, items, createdAt: raw.created_at, expiresAt: raw.expires_at })
}

export function createScoreBatch(
  database: DatabaseSync,
  input: Readonly<{ batchId: string; items: readonly ScoreBatchCandidate[]; createdAt: number; expiresAt: number }>
): void {
  database.prepare(
    `insert into we_media_candidate_score_batch (batch_id, items_json, created_at, expires_at, used_at)
     values (?, ?, ?, ?, null)`
  ).run(input.batchId, JSON.stringify(input.items), input.createdAt, input.expiresAt)
}

/** 清理已过期未用批次（used_at 置为当前时刻），让后续轮次及时建新批而不是留下悬空行。 */
export function expireScoreBatches(database: DatabaseSync, nowMs: number): number {
  const changed = database.prepare(
    `update we_media_candidate_score_batch set used_at = ? where used_at is null and expires_at <= ?`
  ).run(nowMs, nowMs)
  return Number(changed.changes ?? 0)
}

export function discardScoreBatch(database: DatabaseSync, batchId: string, nowMs: number): void {
  database.prepare(
    `update we_media_candidate_score_batch set used_at = ? where batch_id = ? and used_at is null`
  ).run(nowMs, batchId)
}

function invalid(reason: Extract<ScoreBatchResult, { ok: false }>['reason'], detail?: string, batchId?: string): ScoreBatchResult {
  return Object.freeze({
    ok: false, reason,
    ...(detail === undefined ? {} : { detail }),
    ...(batchId === undefined ? {} : { batchId })
  })
}

/**
 * 补评交分（§9.13.5）：一次性批次、覆盖校验、候选仍 pooled/writable/未过期且 content_hash=快照、
 * 当前无 fresh 分；全量通过才一事务写分（origin=backfill）并置批次已用；任一不符整批拒绝。
 */
export function scoreCandidatesByBatch(
  database: DatabaseSync,
  input: Readonly<{ batchId?: unknown; scores?: unknown }>,
  nowMs: number
): ScoreBatchResult {
  const batchId = typeof input.batchId === 'string' && input.batchId.trim() !== '' ? input.batchId.trim() : undefined
  if (batchId === undefined) return invalid('invalid-shape', 'scoreBatchId')
  if (!Array.isArray(input.scores)) return invalid('invalid-shape', 'scores')
  const scores = new Map<string, Readonly<{ dims: CandidateScoreDims; timingUntil?: number }>>()
  for (const entry of input.scores) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return invalid('invalid-shape', 'scores')
    const record = entry as Record<string, unknown>
    const candidateId = typeof record.candidateId === 'string' && record.candidateId.trim() !== ''
      ? record.candidateId.trim()
      : undefined
    if (candidateId === undefined) return invalid('invalid-shape', 'candidateId')
    if (scores.has(candidateId)) return invalid('invalid-shape', `duplicate:${candidateId}`)
    const validated = validateScoreDims(record.score)
    if (!validated.ok) return invalid('invalid-shape', `${candidateId}:${validated.detail}`)
    let timingUntil: number | undefined
    if (record.timingUntil !== undefined && record.timingUntil !== null) {
      timingUntil = parseTimingUntil(record.timingUntil)
      if (timingUntil === undefined) return invalid('invalid-shape', `${candidateId}:timingUntil`)
    }
    scores.set(candidateId, {
      dims: validated.dims,
      ...(timingUntil === undefined ? {} : { timingUntil })
    })
  }
  database.exec('begin immediate')
  try {
    const batch = database.prepare(
      `select batch_id, items_json, expires_at, used_at from we_media_candidate_score_batch where batch_id = ?`
    ).get(batchId) as Readonly<{ batch_id: string; items_json: string; expires_at: number; used_at: number | null }> | undefined
    if (batch === undefined) { database.exec('rollback'); return invalid('batch-missing', undefined, batchId) }
    if (batch.used_at !== null) { database.exec('rollback'); return invalid('batch-used', undefined, batchId) }
    if (batch.expires_at <= nowMs) { database.exec('rollback'); return invalid('batch-expired', undefined, batchId) }
    const items = parseBatchItems(batch.items_json)
    if (items === undefined) { database.exec('rollback'); return invalid('invalid-shape', 'batch-items', batchId) }
    const itemIds = new Set(items.map((item) => item.candidateId))
    if (items.length !== scores.size || scores.size === 0
      || [...scores.keys()].some((id) => !itemIds.has(id))) {
      database.exec('rollback')
      return invalid('scores-mismatch', undefined, batchId)
    }
    const rows: Array<Readonly<{ item: ScoreBatchCandidate; dims: CandidateScoreDims; timingUntil?: number }>> = []
    for (const item of items) {
      const row = database.prepare(
        `select id, status, can_write, valid_until, content_hash, score_total, score_content_hash, score_version
           from we_media_candidate where id = ?`
      ).get(item.candidateId) as Readonly<{
        id: string; status: string; can_write: string; valid_until: number | null
        content_hash: string; score_total: number | null; score_content_hash: string | null
        score_version: number | null
      }> | undefined
      if (row === undefined || (row.status !== 'pooled' && row.status !== 'picked')
        || row.can_write !== 'writable'
        || (row.status === 'pooled' && row.valid_until !== null && row.valid_until <= nowMs)) {
        database.exec('rollback')
        return invalid('status-changed', item.candidateId, batchId)
      }
      if (row.content_hash !== item.contentHash) {
        database.exec('rollback')
        return invalid('content-changed', item.candidateId, batchId)
      }
      if (isScoreFresh(row)) {
        database.exec('rollback')
        return invalid('score-already-fresh', item.candidateId, batchId)
      }
      const validated = scores.get(item.candidateId)!
      rows.push({ item, dims: validated.dims, ...(validated.timingUntil === undefined ? {} : { timingUntil: validated.timingUntil }) })
    }
    const update = database.prepare(
      `update we_media_candidate
          set score_total = ?, score_audience = ?, score_hook = ?, score_wallet = ?, score_timing = ?,
              score_timing_until = ?, score_source = ?, score_writable = ?, scored_at = ?, score_content_hash = ?,
              score_version = ?, score_origin = ?
        where id = ? and status in ('pooled', 'picked') and can_write = 'writable' and content_hash = ?`
    )
    for (const entry of rows) {
      const dims = entry.dims
      // 有旧分（同内容、旧版本）而重打写 recheck；从没打过分仍 backfill。
      const prior = database.prepare('select score_total from we_media_candidate where id = ?')
        .get(entry.item.candidateId) as Readonly<{ score_total: number | null }> | undefined
      const origin = prior?.score_total !== null && prior?.score_total !== undefined ? 'recheck' : 'backfill'
      const changed = update.run(
        scoreTotalOf(dims), dims.audience, dims.hook, dims.wallet, dims.timing, entry.timingUntil ?? null,
        dims.source, dims.writable,
        nowMs, entry.item.contentHash, CANDIDATE_SCORE_VERSION, origin,
        entry.item.candidateId, entry.item.contentHash
      )
      if (Number(changed.changes) !== 1) {
        database.exec('rollback')
        return invalid('content-changed', entry.item.candidateId, batchId)
      }
    }
    database.prepare('update we_media_candidate_score_batch set used_at = ? where batch_id = ? and used_at is null')
      .run(nowMs, batchId)
    database.exec('commit')
    return Object.freeze({ ok: true, batchId, scored: rows.length })
  } catch (error) {
    try { database.exec('rollback') } catch { /* ignore */ }
    throw error
  }
}
