import { createHash, randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import type {
  CandidateCanWrite,
  CandidateContentKind,
  CandidateDecidedByKind,
  CandidatePool,
  CandidateProviderKind,
  CandidateSourceKind,
  CandidateStatus,
  CandidateValidityKind
} from '../contracts/candidate'
import type {
  CandidateDecideInput,
  CandidateDecideResult,
  CandidateDiscardResult,
  CandidateExpireResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult
} from '../contracts/candidateWrite'

/** 安全上界（不用于内容判断；只是防误传超长文本）。 */
export const CANDIDATE_TEXT_MAX_CHARS = 20_000

const POOLS = new Set<CandidatePool>(['material', 'view'])
const CONTENT_KINDS = new Set<CandidateContentKind>(['text', 'image', 'link'])
const PROVIDER_KINDS = new Set<CandidateProviderKind>(['module', 'agent', 'user'])
const SOURCE_KINDS = new Set<CandidateSourceKind>(['news', 'analysis', 'published', 'external', 'user', 'unknown'])
const VALIDITY_KINDS = new Set<CandidateValidityKind>(['duration', 'until_next_release', 'none'])
const DECIDED_BY_KIND: Readonly<Record<CandidateProviderKind, CandidateDecidedByKind>> = {
  module: 'module', agent: 'agent', user: 'user'
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function optionalText(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function contentHashOf(input: CandidateSubmitInput): string {
  const stable = {
    pool: input.pool,
    contentKind: input.contentKind,
    text: input.text,
    title: input.title ?? null,
    url: input.url ?? null,
    imageRef: input.imageRef ?? null,
    sourceKind: input.sourceKind ?? 'unknown',
    sourceRef: input.sourceRef ?? null,
    sourceLabel: input.sourceLabel ?? null,
    userRequest: input.userRequest ?? null,
    providerKind: input.providerKind,
    providerId: input.providerId
  }
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex')
}

function failure(detail: string): CandidateSubmitResult {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

/**
 * 入池唯一写口：形状校验（不判内容/时效/相似）、幂等、`pending_gate` + decision(submit)。
 * 同一 idempotencyKey 重试只产生一条并返回原候选；不同 key 的相同内容不合并。
 */
export function submitCandidate(
  database: DatabaseSync,
  input: CandidateSubmitInput,
  nowMs: number
): CandidateSubmitResult {
  if (!POOLS.has(input.pool)) return failure('pool')
  if (!CONTENT_KINDS.has(input.contentKind)) return failure('contentKind')
  if (!PROVIDER_KINDS.has(input.providerKind)) return failure('providerKind')
  const providerId = nonEmpty(input.providerId)
  const providerLabel = nonEmpty(input.providerLabel)
  if (providerId === undefined) return failure('providerId')
  if (providerLabel === undefined) return failure('providerLabel')
  const sourceKind = input.sourceKind ?? 'unknown'
  if (!SOURCE_KINDS.has(sourceKind)) return failure('sourceKind')
  if (typeof input.text !== 'string') return failure('text')
  if ([...input.text].length > CANDIDATE_TEXT_MAX_CHARS) return failure('text-too-long')
  const url = optionalText(input.url)
  if (url !== undefined && !isHttpUrl(url)) return failure('url')
  const imageRef = optionalText(input.imageRef)
  const imageState = input.imageState ?? (imageRef === undefined ? 'none' : 'stored')
  if (imageState !== 'none' && imageState !== 'stored' && imageState !== 'failed') return failure('imageState')
  if (imageState === 'stored' && imageRef === undefined) return failure('image-ref')
  if (input.contentKind === 'link' && url === undefined) return failure('url-required')
  if (input.contentKind === 'image' && imageRef === undefined && imageState !== 'failed') return failure('image-required')
  const hasContent = input.text.trim() !== '' || url !== undefined || imageRef !== undefined || imageState === 'failed'
  if (!hasContent) return failure('empty-content')
  if (input.text.trim() === '' && input.contentKind === 'text') return failure('empty-content')

  const id = nonEmpty(input.id) ?? `cand-${randomUUID()}`
  const idempotencyKey = optionalText(input.idempotencyKey)
  const sourcePublishedAt = typeof input.sourcePublishedAt === 'number' && Number.isFinite(input.sourcePublishedAt) ? input.sourcePublishedAt : undefined
  const eventAt = typeof input.eventAt === 'number' && Number.isFinite(input.eventAt) ? input.eventAt : undefined
  const contentHash = contentHashOf(input)

  database.exec('begin immediate')
  try {
    if (idempotencyKey !== undefined) {
      const existing = database.prepare(
        'select id, status from we_media_candidate where idempotency_key = ? order by created_at asc, id asc limit 1'
      ).get(idempotencyKey) as { id: string; status: string } | undefined
      if (existing !== undefined) {
        database.exec('commit')
        return Object.freeze({
          ok: true,
          candidate: Object.freeze({ id: existing.id, status: 'pending_gate' as const }),
          idempotent: true
        })
      }
    }
    database.prepare(
      `insert into we_media_candidate (
        id, pool, content_kind, text, url, image_ref, image_state, image_error, title,
        source_kind, source_ref, source_label, source_published_at, user_request,
        provider_kind, provider_id, provider_label, event_at, entered_at, created_at, updated_at,
        status, can_write, validity_kind, gate_attempts, idempotency_key, content_hash
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_gate', 'writable', 'none', 0, ?, ?)`
    ).run(
      id, input.pool, input.contentKind, input.text, url ?? null, imageRef ?? null, imageState,
      optionalText(input.imageError) ?? null, optionalText(input.title) ?? null,
      sourceKind, optionalText(input.sourceRef) ?? null, optionalText(input.sourceLabel) ?? null,
      sourcePublishedAt ?? null, optionalText(input.userRequest) ?? null,
      input.providerKind, providerId, providerLabel, eventAt ?? null, nowMs, nowMs, nowMs,
      idempotencyKey ?? null, contentHash
    )
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'submit', 'pending_gate', 'submitted', ?, ?, ?)`
    ).run(id, DECIDED_BY_KIND[input.providerKind], providerId, nowMs)
    database.exec('commit')
    return Object.freeze({
      ok: true,
      candidate: Object.freeze({ id, status: 'pending_gate' as const }),
      idempotent: false
    })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

type DecisionRow = {
  id: string
  pool: string
  status: CandidateStatus
  gate_session_id: string | null
  content_kind: string
  text: string
  url: string | null
  image_ref: string | null
  image_state: string
}

function readDecisionRow(database: DatabaseSync, id: string): DecisionRow | undefined {
  return database.prepare(
    'select id, pool, status, gate_session_id, content_kind, text, url, image_ref, image_state from we_media_candidate where id = ?'
  ).get(id) as DecisionRow | undefined
}

/**
 * 巳蛇初判决定（CAS：只认 pending_gate 且会话匹配）。形状不合拒绝写入，不猜默认值。
 * accept 必须 writable + 合法有效期；reject 必须 unwritable + none + 理由；failed 记 gate_failed。
 */
export function decideCandidate(
  database: DatabaseSync,
  input: CandidateDecideInput,
  nowMs: number
): CandidateDecideResult {
  const sessionId = nonEmpty(input.sessionId)
  if (sessionId === undefined) return Object.freeze({ ok: false, reason: 'invalid-shape', detail: 'sessionId' })
  const reason = optionalText(input.reason)

  database.exec('begin immediate')
  try {
    const row = readDecisionRow(database, input.candidateId)
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if (row.status !== 'pending_gate') {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
    }
    if (row.gate_session_id !== sessionId) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: row.status })
    }

    let target: 'pooled' | 'rejected' | 'gate_failed'
    let canWrite: CandidateCanWrite
    let validityKind: CandidateValidityKind
    let validityHours: number | undefined
    let validUntil: number | undefined
    let judgedAt: number | undefined = nowMs
    let statusReason: string | undefined = reason
    let validityReason: string | undefined = reason

    if (input.outcome === 'accept') {
      if (input.canWrite !== 'writable') return rollbackInvalid(database, 'canWrite')
      const kind = input.validityKind
      if (kind === undefined || !VALIDITY_KINDS.has(kind)) return rollbackInvalid(database, 'validityKind')
      if (kind === 'duration') {
        if (typeof input.validityHours !== 'number' || !Number.isInteger(input.validityHours) || input.validityHours <= 0) {
          return rollbackInvalid(database, 'validityHours')
        }
        validityHours = input.validityHours
        validUntil = nowMs + validityHours * 3_600_000
      } else if (kind === 'until_next_release') {
        if (typeof input.validUntil !== 'number' || !Number.isFinite(input.validUntil) || input.validUntil <= 0) {
          return rollbackInvalid(database, 'validUntil')
        }
        validUntil = input.validUntil
      } else if (input.validUntil !== undefined && input.validUntil !== null) {
        return rollbackInvalid(database, 'validUntil-none')
      }
      target = 'pooled'
      canWrite = 'writable'
      validityKind = kind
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

    const changed = database.prepare(
      `update we_media_candidate
          set status = ?, can_write = ?, validity_kind = ?, validity_hours = ?, valid_until = ?,
              status_reason = ?, validity_reason = ?, status_by = ?, status_at = ?, judged_at = ?,
              gate_session_id = null, gate_claimed_at = null, updated_at = ?
        where id = ? and status = 'pending_gate' and gate_session_id = ?`
    ).run(
      target, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      statusReason ?? null, validityReason ?? null, input.decidedBy ?? 'zodiac-snake', nowMs, judgedAt ?? null,
      nowMs, input.candidateId, sessionId
    )
    if (Number(changed.changes) !== 1) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'conflict' })
    }
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, can_write, validity_kind, validity_hours, valid_until,
        reason, decided_by_kind, decided_by, session_id, decided_at
      ) values (?, 'gate', 'pending_gate', ?, ?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?)`
    ).run(
      input.candidateId, target, input.outcome, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      reason ?? null, input.decidedBy ?? 'zodiac-snake', sessionId, nowMs
    )
    database.exec('commit')
    return Object.freeze({ ok: true, status: target })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

function rollbackInvalid(database: DatabaseSync, detail: string): CandidateDecideResult {
  database.exec('rollback')
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

/** 用户/入口丢弃（作废）：只允许未成单的 pending_gate/gate_failed/pooled/rejected；理由必填。 */
export function discardCandidate(
  database: DatabaseSync,
  input: Readonly<{ candidateId: string; reason: string; decidedBy?: string; decidedByKind?: CandidateDecidedByKind }>,
  nowMs: number
): CandidateDiscardResult {
  const reason = nonEmpty(input.reason)
  if (reason === undefined) return Object.freeze({ ok: false, reason: 'invalid-shape' })
  database.exec('begin immediate')
  try {
    const row = readDecisionRow(database, input.candidateId)
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if (!['pending_gate', 'gate_failed', 'pooled', 'rejected'].includes(row.status)) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
    }
    database.prepare(
      `update we_media_candidate
          set status = 'discarded', status_reason = ?, status_by = ?, status_at = ?, updated_at = ?,
              gate_session_id = null, gate_claimed_at = null
        where id = ? and status = ?`
    ).run(reason, input.decidedBy ?? 'user', nowMs, nowMs, input.candidateId, row.status)
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
      ) values (?, 'discard', ?, 'discarded', 'discarded', ?, ?, ?, ?)`
    ).run(input.candidateId, row.status, reason, input.decidedByKind ?? 'user', input.decidedBy ?? 'user', nowMs)
    database.exec('commit')
    return Object.freeze({ ok: true, status: 'discarded' })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

/** 判定未成重试：gate_failed → pending_gate，留痕 retry；不自动循环。 */
export function retryCandidate(
  database: DatabaseSync,
  input: Readonly<{ candidateId: string; reason?: string; decidedBy?: string; decidedByKind?: CandidateDecidedByKind }>,
  nowMs: number
): CandidateRetryResult {
  database.exec('begin immediate')
  try {
    const row = readDecisionRow(database, input.candidateId)
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if (row.status !== 'gate_failed') {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
    }
    database.prepare(
      `update we_media_candidate
          set status = 'pending_gate', status_reason = null, gate_session_id = null, gate_claimed_at = null, updated_at = ?
        where id = ? and status = 'gate_failed'`
    ).run(nowMs, input.candidateId)
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, reason, decided_by_kind, decided_by, decided_at
      ) values (?, 'retry', 'gate_failed', 'pending_gate', 'retry', ?, ?, ?, ?)`
    ).run(input.candidateId, input.reason ?? null, input.decidedByKind ?? 'system', input.decidedBy ?? 'retry_post_candidate', nowMs)
    database.exec('commit')
    return Object.freeze({ ok: true, status: 'pending_gate' })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

/**
 * 到期移出：扫 pooled 且 valid_until <= now → status=expired + expired_at + decision(expire)。
 * 不改 picked/used；不删行；不叫醒巳蛇。
 */
export function expireCandidates(database: DatabaseSync, nowMs: number): CandidateExpireResult {
  database.exec('begin immediate')
  try {
    const rows = database.prepare(
      `select id from we_media_candidate
        where status = 'pooled' and valid_until is not null and valid_until <= ?
        order by entered_at asc, id asc`
    ).all(nowMs) as ReadonlyArray<Record<string, unknown>>
    const update = database.prepare(
      `update we_media_candidate
          set status = 'expired', expired_at = coalesce(expired_at, ?), status_at = ?, updated_at = ?
        where id = ? and status = 'pooled'`
    )
    const decision = database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'expire', 'pooled', 'expired', 'expired', 'system', 'candidate-expiry', ?)`
    )
    let expired = 0
    for (const row of rows) {
      const id = String(row.id)
      const changed = update.run(nowMs, nowMs, nowMs, id)
      if (Number(changed.changes) !== 1) continue
      decision.run(id, nowMs)
      expired += 1
    }
    database.exec('commit')
    return Object.freeze({ expired })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
