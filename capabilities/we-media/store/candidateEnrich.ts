import type { DatabaseSync } from 'node:sqlite'

import type { CandidateStatus } from '../contracts/candidate'
import type { CandidateEnrichInput, CandidateEnrichResult } from '../contracts/candidateWrite'
import { CANDIDATE_TEXT_MAX_CHARS, contentHashFrom } from './candidateWrite'

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

type EnrichRow = Readonly<{
  id: string
  pool: string
  content_kind: string
  text: string
  title: string | null
  url: string | null
  image_ref: string | null
  source_kind: string
  source_ref: string | null
  source_label: string | null
  user_request: string | null
  provider_kind: string
  provider_id: string
  event_at: number | null
  status: CandidateStatus
  picked_post_id: string | null
  gate_session_id: string | null
  content_hash: string
}>

function enrichInvalid(detail: string): CandidateEnrichResult {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

/**
 * 候选来源同步的窄写口（§13）：按 idempotencyKey/sourceRef 定位，仅 pending_gate/pooled 且未 picked 时
 * 补写 title/text/sourceLabel/eventAt/contentHash；不改 id/状态/decision/初读占用；无变化不写。
 * 判定未成（gate_failed）同样可补写；rejected 热点在 worthy+解读到达时经一次性例外同条再初读
 * （写 recheck 留痕；已用过即终止）。
 */
export function enrichCandidate(
  database: DatabaseSync,
  input: CandidateEnrichInput,
  nowMs: number
): CandidateEnrichResult {
  const idempotencyKey = optionalText(input.idempotencyKey)
  const sourceRef = optionalText(input.sourceRef)
  if (idempotencyKey === undefined && sourceRef === undefined) return enrichInvalid('locator')
  if (input.text !== undefined) {
    if (typeof input.text !== 'string') return enrichInvalid('text')
    if ([...input.text].length > CANDIDATE_TEXT_MAX_CHARS) return enrichInvalid('text-too-long')
  }
  if (input.title !== undefined && (typeof input.title !== 'string' || input.title.trim() === '')) return enrichInvalid('title')
  if (input.url !== undefined) {
    if (typeof input.url !== 'string' || input.url.trim() === '' || !isHttpUrl(input.url.trim())) return enrichInvalid('url')
  }
  if (input.sourceLabel !== undefined && (typeof input.sourceLabel !== 'string' || input.sourceLabel.trim() === '')) {
    return enrichInvalid('sourceLabel')
  }
  if (input.eventAt !== undefined && (typeof input.eventAt !== 'number' || !Number.isFinite(input.eventAt))) {
    return enrichInvalid('eventAt')
  }
  if (input.text === undefined && input.title === undefined && input.url === undefined
    && input.sourceLabel === undefined && input.eventAt === undefined) {
    return enrichInvalid('no-changes')
  }
  const clauses: string[] = []
  const values: Array<string> = []
  if (idempotencyKey !== undefined) {
    clauses.push('idempotency_key = ?')
    values.push(idempotencyKey)
  }
  if (sourceRef !== undefined) {
    clauses.push('source_ref = ?')
    values.push(sourceRef)
  }
  database.exec('begin immediate')
  try {
    const row = database.prepare(
      `select id, pool, content_kind, text, title, url, image_ref, source_kind, source_ref,
              source_label, user_request, provider_kind, provider_id, event_at, status,
              picked_post_id, gate_session_id, content_hash
         from we_media_candidate
        where ${clauses.join(' and ')}
        order by created_at asc, id asc limit 1`
    ).get(...values) as EnrichRow | undefined
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    const requeueRequested = input.requeueRejected === true && row.status === 'rejected'
    const enrichable = row.status === 'pending_gate' || row.status === 'pooled' || row.status === 'gate_failed'
    if (row.picked_post_id !== null || (!enrichable && !requeueRequested)) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status })
    }
    if (row.status === 'pending_gate' && row.gate_session_id !== null) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status, detail: 'gate-in-flight' })
    }
    if (requeueRequested) {
      const already = database.prepare(
        `select 1 as hit from we_media_candidate_decision where candidate_id = ? and reason = 'worthy-recheck' limit 1`
      ).get(row.id) as { hit: number } | undefined
      if (already !== undefined) {
        database.exec('commit')
        return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status })
      }
    }
    const nextText = input.text ?? row.text
    const nextTitle = input.title !== undefined ? input.title.trim() : row.title
    const nextUrl = input.url !== undefined ? input.url.trim() : row.url
    const nextSourceLabel = input.sourceLabel !== undefined ? input.sourceLabel.trim() : row.source_label
    const nextEventAt = input.eventAt !== undefined ? input.eventAt : row.event_at
    const nextHash = contentHashFrom({
      pool: row.pool,
      contentKind: row.content_kind,
      text: nextText,
      title: nextTitle,
      url: nextUrl,
      imageRef: row.image_ref,
      sourceKind: row.source_kind,
      sourceRef: row.source_ref,
      sourceLabel: nextSourceLabel,
      userRequest: row.user_request,
      providerKind: row.provider_kind,
      providerId: row.provider_id
    })
    const unchanged = nextText === row.text && nextTitle === row.title && nextUrl === row.url
      && nextSourceLabel === row.source_label && nextEventAt === row.event_at && nextHash === row.content_hash
    if (unchanged && !requeueRequested) {
      database.exec('commit')
      return Object.freeze({ ok: true, id: row.id, updated: false })
    }
    if (requeueRequested) {
      const changed = database.prepare(
        `update we_media_candidate
            set text = ?, title = ?, url = ?, source_label = ?, event_at = ?, content_hash = ?, updated_at = ?,
                score_total = null, score_audience = null, score_hook = null, score_wallet = null,
                score_timing = null, score_timing_until = null, score_source = null, score_writable = null, scored_at = null,
                score_content_hash = null, score_version = null, score_origin = null,
                timeliness_kind = null, timeliness_anchor_at = null, timeliness_reviewed_at = null,
                status = 'pending_gate', status_reason = null, status_by = null, status_at = null,
                can_write = 'writable', validity_kind = 'none', validity_hours = null, valid_until = null,
                validity_reason = null, judged_at = null, expired_at = null,
                gate_session_id = null, gate_claimed_at = null, gate_attempts = 0,
                gate_last_error = null, gate_last_attempt_at = null
          where id = ? and status = 'rejected'`
      ).run(nextText, nextTitle, nextUrl, nextSourceLabel, nextEventAt, nextHash, nowMs, row.id)
      if (Number(changed.changes) !== 1) {
        database.exec('rollback')
        return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status })
      }
      database.prepare(
        `insert into we_media_candidate_decision (
          candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
        ) values (?, 'recheck', 'rejected', 'pending_gate', 'requeued', 'worthy-recheck', 'system', 'candidate-source-sync', ?)`
      ).run(row.id, nowMs)
      database.exec('commit')
      return Object.freeze({ ok: true, id: row.id, updated: true, requeued: true })
    }
    if (row.status === 'pooled') {
      const changed = database.prepare(
        `update we_media_candidate
            set text = ?, title = ?, url = ?, source_label = ?, event_at = ?, content_hash = ?, updated_at = ?,
                score_total = null, score_audience = null, score_hook = null, score_wallet = null,
                score_timing = null, score_timing_until = null, score_source = null, score_writable = null, scored_at = null,
                score_content_hash = null, score_version = null, score_origin = null,
                timeliness_kind = null, timeliness_anchor_at = null, timeliness_reviewed_at = null,
                status = 'pending_gate', status_reason = null, status_by = null, status_at = null,
                can_write = 'writable', validity_kind = 'none', validity_hours = null, valid_until = null,
                validity_reason = null, judged_at = null, expired_at = null,
                gate_session_id = null, gate_claimed_at = null, gate_attempts = 0,
                gate_last_error = null, gate_last_attempt_at = null
          where id = ? and status = 'pooled' and picked_post_id is null`
      ).run(nextText, nextTitle, nextUrl, nextSourceLabel, nextEventAt, nextHash, nowMs, row.id)
      if (Number(changed.changes) !== 1) {
        database.exec('rollback')
        return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status })
      }
      database.prepare(
        `insert into we_media_candidate_decision (
          candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
        ) values (?, 'recheck', 'pooled', 'pending_gate', 'content-updated', 'content-updated', 'system', 'candidate-enrich', ?)`
      ).run(row.id, nowMs)
      database.exec('commit')
      return Object.freeze({ ok: true, id: row.id, updated: true, requeued: true })
    }
    if (row.status === 'pending_gate') {
      database.prepare(
        `update we_media_candidate
            set text = ?, title = ?, url = ?, source_label = ?, event_at = ?, content_hash = ?, updated_at = ?,
                score_total = null, score_audience = null, score_hook = null, score_wallet = null,
                score_timing = null, score_timing_until = null, score_source = null, score_writable = null, scored_at = null,
                score_content_hash = null, score_version = null, score_origin = null,
                timeliness_kind = null, timeliness_anchor_at = null, timeliness_reviewed_at = null
          where id = ? and status in ('pending_gate','gate_failed') and picked_post_id is null`
      ).run(nextText, nextTitle, nextUrl, nextSourceLabel, nextEventAt, nextHash, nowMs, row.id)
    } else {
      database.prepare(
        `update we_media_candidate
            set text = ?, title = ?, url = ?, source_label = ?, event_at = ?, content_hash = ?, updated_at = ?
          where id = ? and status in ('pending_gate','gate_failed') and picked_post_id is null`
      ).run(nextText, nextTitle, nextUrl, nextSourceLabel, nextEventAt, nextHash, nowMs, row.id)
    }
    database.exec('commit')
    return Object.freeze({ ok: true, id: row.id, updated: true })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
