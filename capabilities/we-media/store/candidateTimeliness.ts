/**
 * §9.17 时效硬规则：已公布数据实际值 3 小时 + 现有池一次性复评/清出。
 *
 * 代码只做「AI 声明的结构化事实 + 声明窗口」的校验与执行，不按文案/关键词判类型：
 * - 3 小时常量单点在这里；decideCandidate 用它算 deadline；
 * - 一次性复评批次（30 分钟 TTL、最多 5 条/正文≤6000 字、按最老事件/来源/入池时间先审）；
 * - expire → 离池（status='expired'）+ decision 留痕；keep → 可选只收紧有效期/时效窗口，
 *   不改分数；`timeliness_reviewed_at` 防止重复叫醒；不删记录、不重发。
 */
import type { DatabaseSync } from 'node:sqlite'

import type { CandidatePool } from '../contracts/candidate'
import { currentScoreOf, parseTimingUntil, timingUntilOf } from './candidateScore'

export { RELEASED_ACTUAL_WINDOW_MS } from '../contracts/candidateValidityPolicy'
export const CANDIDATE_TIMELINESS_BATCH_TTL_MS = 30 * 60_000
export const CANDIDATE_TIMELINESS_BATCH_MAX_ITEMS = 5
export const CANDIDATE_TIMELINESS_BATCH_MAX_CHARS = 6_000

export type TimelinessBatchCandidate = Readonly<{
  candidateId: string
  contentHash: string
}>

export type PendingTimelinessCandidate = Readonly<{
  id: string
  pool: CandidatePool
  text: string
  title?: string
  url?: string
  sourceLabel?: string
  sourceRef?: string
  eventAt?: number
  sourcePublishedAt?: number
  enteredAt: number
  contentHash: string
  validUntil?: number
  timingUntil?: number
  scoreTotal?: number
  currentScore?: number
}>

export type ActiveTimelinessBatch = Readonly<{
  batchId: string
  items: readonly TimelinessBatchCandidate[]
  createdAt: number
  expiresAt: number
}>

export type TimelinessBatchResult =
  | Readonly<{ ok: true; batchId: string; expired: number; kept: number }>
  | Readonly<{
      ok: false
      reason:
        | 'invalid-shape'
        | 'batch-missing'
        | 'batch-used'
        | 'batch-expired'
        | 'verdicts-mismatch'
        | 'content-changed'
        | 'status-changed'
        | 'already-reviewed'
        | 'widen-not-allowed'
      detail?: string
      batchId?: string
    }>

const PENDING_WHERE = `
  status = 'pooled' and can_write = 'writable' and (valid_until is null or valid_until > ?)
  and timeliness_reviewed_at is null
  and (length(trim(text)) > 0 or (url is not null and trim(url) <> ''))
`

export function pendingTimelinessCandidates(
  database: DatabaseSync,
  nowMs: number,
  limit = CANDIDATE_TIMELINESS_BATCH_MAX_ITEMS,
  maxChars = CANDIDATE_TIMELINESS_BATCH_MAX_CHARS
): readonly PendingTimelinessCandidate[] {
  const rows = database.prepare(
    `select id, pool, text, title, url, source_label, source_ref, event_at, source_published_at,
            entered_at, content_hash, valid_until, score_timing_until, validity_kind, validity_hours, judged_at,
            score_total, score_money, score_figure, score_drama, score_audience, score_timing, score_evidence,
            score_content_hash, score_version
       from we_media_candidate
      where ${PENDING_WHERE}
      order by coalesce(event_at, source_published_at, entered_at) asc, id asc`
  ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
  const selected: PendingTimelinessCandidate[] = []
  let chars = 0
  for (const raw of rows) {
    if (selected.length >= limit) break
    const text = String(raw.text ?? '')
    if (selected.length > 0 && chars + text.length > maxChars) break
    const current = currentScoreOf(raw, nowMs)
    selected.push(Object.freeze({
      id: String(raw.id),
      pool: String(raw.pool) as CandidatePool,
      text,
      ...(typeof raw.title === 'string' && raw.title !== '' ? { title: raw.title } : {}),
      ...(typeof raw.url === 'string' && raw.url !== '' ? { url: raw.url } : {}),
      ...(typeof raw.source_label === 'string' && raw.source_label !== '' ? { sourceLabel: raw.source_label } : {}),
      ...(typeof raw.source_ref === 'string' && raw.source_ref !== '' ? { sourceRef: raw.source_ref } : {}),
      ...(typeof raw.event_at === 'number' ? { eventAt: raw.event_at } : {}),
      ...(typeof raw.source_published_at === 'number' ? { sourcePublishedAt: raw.source_published_at } : {}),
      enteredAt: Number(raw.entered_at),
      contentHash: String(raw.content_hash),
      ...(typeof raw.valid_until === 'number' ? { validUntil: raw.valid_until } : {}),
      ...(timingUntilOf(raw) === null ? {} : { timingUntil: timingUntilOf(raw)! }),
      ...(typeof raw.score_total === 'number' ? { scoreTotal: raw.score_total } : {}),
      ...(current === undefined ? {} : { currentScore: current.total })
    }))
    chars += text.length
  }
  return Object.freeze(selected)
}

export function hasPendingTimelinessCandidates(database: DatabaseSync, nowMs: number): boolean {
  return database.prepare(`select 1 as hit from we_media_candidate where ${PENDING_WHERE} limit 1`).get(nowMs) !== undefined
}

function parseBatchItems(raw: unknown): readonly TimelinessBatchCandidate[] | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return undefined
    const items: TimelinessBatchCandidate[] = []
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

export function activeTimelinessBatch(database: DatabaseSync, nowMs: number): ActiveTimelinessBatch | undefined {
  const raw = database.prepare(
    `select batch_id, items_json, created_at, expires_at from we_media_candidate_timeliness_batch
      where used_at is null and expires_at > ? order by created_at asc, batch_id asc limit 1`
  ).get(nowMs) as Readonly<{ batch_id: string; items_json: string; created_at: number; expires_at: number }> | undefined
  if (raw === undefined) return undefined
  const items = parseBatchItems(raw.items_json)
  if (items === undefined) return undefined
  return Object.freeze({ batchId: raw.batch_id, items, createdAt: raw.created_at, expiresAt: raw.expires_at })
}

export function createTimelinessBatch(
  database: DatabaseSync,
  input: Readonly<{ batchId: string; items: readonly TimelinessBatchCandidate[]; createdAt: number; expiresAt: number }>
): void {
  database.prepare(
    `insert into we_media_candidate_timeliness_batch (batch_id, items_json, created_at, expires_at, used_at)
     values (?, ?, ?, ?, null)`
  ).run(input.batchId, JSON.stringify(input.items), input.createdAt, input.expiresAt)
}

export function discardTimelinessBatch(database: DatabaseSync, batchId: string, nowMs: number): void {
  database.prepare(
    'update we_media_candidate_timeliness_batch set used_at = ? where batch_id = ? and used_at is null'
  ).run(nowMs, batchId)
}

function invalid(reason: Extract<TimelinessBatchResult, { ok: false }>['reason'], detail?: string, batchId?: string): TimelinessBatchResult {
  return Object.freeze({
    ok: false, reason,
    ...(detail === undefined ? {} : { detail }),
    ...(batchId === undefined ? {} : { batchId })
  })
}

type Verdict = Readonly<{
  candidateId: string
  action: 'expire' | 'keep'
  validUntil?: number
  timingUntil?: number
  reason: string
}>

function parseVerdicts(raw: unknown): ReadonlyMap<string, Verdict> | { error: string } {
  if (!Array.isArray(raw)) return { error: 'verdicts' }
  const verdicts = new Map<string, Verdict>()
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) return { error: 'verdicts' }
    const record = entry as Record<string, unknown>
    const candidateId = typeof record.candidateId === 'string' && record.candidateId.trim() !== ''
      ? record.candidateId.trim()
      : undefined
    if (candidateId === undefined) return { error: 'candidateId' }
    if (verdicts.has(candidateId)) return { error: `duplicate:${candidateId}` }
    const action = record.action
    if (action !== 'expire' && action !== 'keep') return { error: `${candidateId}:action` }
    const reason = typeof record.reason === 'string' ? record.reason.trim() : ''
    if (reason === '') return { error: `${candidateId}:reason` }
    let validUntil: number | undefined
    let timingUntil: number | undefined
    if (record.validUntil !== undefined && record.validUntil !== null) {
      validUntil = parseTimingUntil(record.validUntil)
      if (validUntil === undefined) return { error: `${candidateId}:validUntil` }
    }
    if (record.timingUntil !== undefined && record.timingUntil !== null) {
      timingUntil = parseTimingUntil(record.timingUntil)
      if (timingUntil === undefined) return { error: `${candidateId}:timingUntil` }
    }
    verdicts.set(candidateId, Object.freeze({
      candidateId, action, reason,
      ...(validUntil === undefined ? {} : { validUntil }),
      ...(timingUntil === undefined ? {} : { timingUntil })
    }))
  }
  return verdicts
}

/**
 * 一次性复评写回（§9.17.5）：批次/覆盖/状态/内容 hash 全量校验通过才一事务写。
 * expire → 离池（expired）+ decision(expire) 留痕；keep → 只许收紧 validUntil/timingUntil +
 * decision(recheck) 留痕；两者都写 timeliness_reviewed_at；任一不符整批拒绝。
 */
export function reviewCandidatesByBatch(
  database: DatabaseSync,
  input: Readonly<{ batchId?: unknown; verdicts?: unknown }>,
  nowMs: number
): TimelinessBatchResult {
  const batchId = typeof input.batchId === 'string' && input.batchId.trim() !== '' ? input.batchId.trim() : undefined
  if (batchId === undefined) return invalid('invalid-shape', 'scoreBatchId')
  const parsed = parseVerdicts(input.verdicts)
  if ('error' in parsed) return invalid('invalid-shape', parsed.error)
  const verdicts = parsed
  database.exec('begin immediate')
  try {
    const batch = database.prepare(
      'select batch_id, items_json, expires_at, used_at from we_media_candidate_timeliness_batch where batch_id = ?'
    ).get(batchId) as Readonly<{ batch_id: string; items_json: string; expires_at: number; used_at: number | null }> | undefined
    if (batch === undefined) { database.exec('rollback'); return invalid('batch-missing', undefined, batchId) }
    if (batch.used_at !== null) { database.exec('rollback'); return invalid('batch-used', undefined, batchId) }
    if (batch.expires_at <= nowMs) { database.exec('rollback'); return invalid('batch-expired', undefined, batchId) }
    const items = parseBatchItems(batch.items_json)
    if (items === undefined) { database.exec('rollback'); return invalid('invalid-shape', 'batch-items', batchId) }
    const itemIds = new Set(items.map((item) => item.candidateId))
    if (items.length !== verdicts.size || [...verdicts.keys()].some((id) => !itemIds.has(id))) {
      database.exec('rollback')
      return invalid('verdicts-mismatch', undefined, batchId)
    }
    const rowStmt = database.prepare(
      `select id, status, can_write, valid_until, content_hash, score_timing_until, timeliness_reviewed_at
         from we_media_candidate where id = ?`
    )
    const plan: Array<Readonly<{ item: TimelinessBatchCandidate; verdict: Verdict; row: Record<string, unknown> }>> = []
    for (const item of items) {
      const row = rowStmt.get(item.candidateId) as Record<string, unknown> | undefined
      if (row === undefined || row.status !== 'pooled' || row.can_write !== 'writable'
        || (typeof row.valid_until === 'number' && row.valid_until <= nowMs)) {
        database.exec('rollback')
        return invalid('status-changed', item.candidateId, batchId)
      }
      if (row.content_hash !== item.contentHash) {
        database.exec('rollback')
        return invalid('content-changed', item.candidateId, batchId)
      }
      if (row.timeliness_reviewed_at !== null && row.timeliness_reviewed_at !== undefined) {
        database.exec('rollback')
        return invalid('already-reviewed', item.candidateId, batchId)
      }
      const verdict = verdicts.get(item.candidateId)!
      if (verdict.action === 'keep') {
        if (verdict.validUntil !== undefined && typeof row.valid_until === 'number' && verdict.validUntil > row.valid_until) {
          database.exec('rollback')
          return invalid('widen-not-allowed', `${item.candidateId}:validUntil`, batchId)
        }
        if (verdict.timingUntil !== undefined) {
          const currentEffective = timingUntilOf(row)
          if (currentEffective !== null && verdict.timingUntil > currentEffective) {
            database.exec('rollback')
            return invalid('widen-not-allowed', `${item.candidateId}:timingUntil`, batchId)
          }
        }
      }
      plan.push({ item, verdict, row })
    }
    let expired = 0
    let kept = 0
    for (const entry of plan) {
      const { item, verdict, row } = entry
      if (verdict.action === 'expire') {
        const changed = database.prepare(
          `update we_media_candidate
              set status = 'expired', expired_at = coalesce(expired_at, ?), status_at = ?,
                  updated_at = ?, timeliness_reviewed_at = ?
            where id = ? and status = 'pooled' and content_hash = ? and timeliness_reviewed_at is null`
        ).run(nowMs, nowMs, nowMs, nowMs, item.candidateId, item.contentHash)
        if (Number(changed.changes) !== 1) {
          database.exec('rollback')
          return invalid('status-changed', item.candidateId, batchId)
        }
        database.prepare(
          `insert into we_media_candidate_decision (
            candidate_id, kind, from_status, to_status, outcome, reason,
            decided_by_kind, decided_by, decided_at
          ) values (?, 'expire', 'pooled', 'expired', 'expired', ?, 'agent', 'zodiac-snake', ?)`
        ).run(item.candidateId, `timeliness-review: ${verdict.reason}`, nowMs)
        expired += 1
        continue
      }
      const sets: string[] = ['timeliness_reviewed_at = ?', 'updated_at = ?']
      const args: Array<string | number | null> = [nowMs, nowMs]
      if (verdict.validUntil !== undefined) {
        sets.push("validity_kind = 'until_next_release'", 'validity_hours = null', 'valid_until = ?')
        args.push(verdict.validUntil)
      }
      if (verdict.timingUntil !== undefined) {
        sets.push('score_timing_until = ?')
        args.push(verdict.timingUntil)
      }
      const changed = database.prepare(
        `update we_media_candidate set ${sets.join(', ')}
          where id = ? and status = 'pooled' and content_hash = ? and timeliness_reviewed_at is null`
      ).run(...args, item.candidateId, item.contentHash)
      if (Number(changed.changes) !== 1) {
        database.exec('rollback')
        return invalid('status-changed', item.candidateId, batchId)
      }
      database.prepare(
        `insert into we_media_candidate_decision (
          candidate_id, kind, from_status, to_status, outcome, reason,
          decided_by_kind, decided_by, decided_at
        ) values (?, 'recheck', 'pooled', 'pooled', 'timeliness-reviewed', ?, 'agent', 'zodiac-snake', ?)`
      ).run(item.candidateId, verdict.reason, nowMs)
      kept += 1
      void row
    }
    database.prepare('update we_media_candidate_timeliness_batch set used_at = ? where batch_id = ? and used_at is null')
      .run(nowMs, batchId)
    database.exec('commit')
    return Object.freeze({ ok: true, batchId, expired, kept })
  } catch (error) {
    try { database.exec('rollback') } catch { /* ignore */ }
    throw error
  }
}
