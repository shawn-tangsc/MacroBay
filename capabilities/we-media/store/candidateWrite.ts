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
  CandidateEnrichInput,
  CandidateEnrichResult,
  CandidateExpireResult,
  CandidateRetryResult,
  CandidateSubmitInput,
  CandidateSubmitResult,
  CandidateSupersedeResult
} from '../contracts/candidateWrite'
import { readDecisionRow, type DecisionRow } from './candidateDecide'
export { decideCandidate, supersedeCandidate } from './candidateDecide'

/** 安全上界（不用于内容判断；只是防误传超长文本）。 */
export const CANDIDATE_TEXT_MAX_CHARS = 20_000

const POOLS = new Set<CandidatePool>(['material', 'view'])
const CONTENT_KINDS = new Set<CandidateContentKind>(['text', 'image', 'link'])
const PROVIDER_KINDS = new Set<CandidateProviderKind>(['module', 'agent', 'user'])
const SOURCE_KINDS = new Set<CandidateSourceKind>(['news', 'analysis', 'published', 'external', 'user', 'unknown'])
const DECIDED_BY_KIND: Readonly<Record<CandidateProviderKind, CandidateDecidedByKind>> = {
  module: 'module', agent: 'agent', user: 'user'
}

const URL_TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'igshid', 'si'
])

/** 规范化 URL（§9.10.4）：仅 http(s)；小写 scheme/host、去默认端口、去 www.、去 fragment、去末尾斜杠、
 *  去掉已知跟踪参数（utm_* 及各平台 click id），其余 query 按键排序。不做内容/相似度判断。 */
export function normalizeCandidateUrl(value: string): string | undefined {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined
  url.protocol = url.protocol.toLowerCase()
  url.hostname = url.hostname.toLowerCase().replace(/^www\./u, '')
  // URL 会自动省默认端口；显式写默认端口也归一。
  if ((url.protocol === 'http:' && url.port === '80') || (url.protocol === 'https:' && url.port === '443')) url.port = ''
  url.hash = ''
  url.pathname = url.pathname.replace(/\/+$/u, '') || '/'
  const kept: Array<[string, string]> = []
  for (const [key, paramValue] of url.searchParams.entries()) {
    const lower = key.toLowerCase()
    if (lower.startsWith('utm_') || URL_TRACKING_PARAMS.has(lower)) continue
    kept.push([key, paramValue])
  }
  kept.sort(([a, av], [b, bv]) => a.localeCompare(b) || av.localeCompare(bv))
  url.search = ''
  for (const [key, paramValue] of kept) url.searchParams.append(key, paramValue)
  return url.toString()
}

/** 规范化标题（§9.10.4）：NFKC、去首尾空白、合并连续空白、小写；仅精确相等；空标题不产生键。 */
export function normalizeCandidateTitle(value: string): string | undefined {
  const normalized = value.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  return normalized === '' ? undefined : normalized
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

type ContentHashFields = Readonly<{
  pool: string
  contentKind: string
  text: string
  title: string | null
  url: string | null
  imageRef: string | null
  sourceKind: string
  sourceRef: string | null
  sourceLabel: string | null
  userRequest: string | null
  providerKind: string
  providerId: string
}>

function contentHashFrom(fields: ContentHashFields): string {
  const stable = {
    pool: fields.pool,
    contentKind: fields.contentKind,
    text: fields.text,
    title: fields.title,
    url: fields.url,
    imageRef: fields.imageRef,
    sourceKind: fields.sourceKind,
    sourceRef: fields.sourceRef,
    sourceLabel: fields.sourceLabel,
    userRequest: fields.userRequest,
    providerKind: fields.providerKind,
    providerId: fields.providerId
  }
  return createHash('sha256').update(JSON.stringify(stable)).digest('hex')
}

function contentHashOf(input: CandidateSubmitInput): string {
  return contentHashFrom({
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
  })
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
  const eventKey = nonEmpty(input.eventKey)
  const contentHash = contentHashOf(input)
  const dedupeKeys: Array<Readonly<{ key: string; kind: 'url' | 'title' }>> = []
  if (url !== undefined) {
    const normalizedUrl = normalizeCandidateUrl(url)
    if (normalizedUrl !== undefined) dedupeKeys.push({ key: `url:${normalizedUrl}`, kind: 'url' })
  }
  // 生成型标题（博主帖 @handle 的博主帖（观点））不做标题键，只用其原帖 URL 键。
  if (!(input.sourceRef?.startsWith('x-post:') ?? false) && input.title !== undefined) {
    const normalizedTitle = normalizeCandidateTitle(input.title)
    if (normalizedTitle !== undefined) dedupeKeys.push({ key: `title:${normalizedTitle}`, kind: 'title' })
  }
  const dedupeHitOf = (): Readonly<{ ok: true; candidate: Readonly<{ id: string; status: CandidateStatus }>; idempotent: true; dedupeKind: 'url' | 'title' }> | undefined => {
    for (const entry of dedupeKeys) {
      const hit = database.prepare(
        `select d.candidate_id as id, d.kind as kind, c.status as status
           from we_media_candidate_dedupe d join we_media_candidate c on c.id = d.candidate_id
          where d.key = ? limit 1`
      ).get(entry.key) as { id: string; kind: 'url' | 'title'; status: CandidateStatus } | undefined
      if (hit !== undefined) {
        return Object.freeze({
          ok: true as const,
          candidate: Object.freeze({ id: hit.id, status: hit.status }),
          idempotent: true as const,
          dedupeKind: hit.kind
        })
      }
    }
    return undefined
  }

  database.exec('begin immediate')
  try {
    if (idempotencyKey !== undefined) {
      const existing = database.prepare(
        'select id, status from we_media_candidate where idempotency_key = ? order by created_at asc, id asc limit 1'
      ).get(idempotencyKey) as { id: string; status: CandidateStatus } | undefined
      if (existing !== undefined) {
        database.exec('commit')
        return Object.freeze({
          ok: true,
          candidate: Object.freeze({ id: existing.id, status: existing.status }),
          idempotent: true
        })
      }
    }
    const hit = dedupeHitOf()
    if (hit !== undefined) {
      database.exec('commit')
      return hit
    }
    database.prepare(
      `insert into we_media_candidate (
        id, pool, content_kind, text, url, image_ref, image_state, image_error, title,
        source_kind, source_ref, source_label, source_published_at, user_request,
        provider_kind, provider_id, provider_label, event_at, entered_at, created_at, updated_at,
        status, can_write, validity_kind, gate_attempts, idempotency_key, content_hash, event_key
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_gate', 'writable', 'none', 0, ?, ?, ?)`
    ).run(
      id, input.pool, input.contentKind, input.text, url ?? null, imageRef ?? null, imageState,
      optionalText(input.imageError) ?? null, optionalText(input.title) ?? null,
      sourceKind, optionalText(input.sourceRef) ?? null, optionalText(input.sourceLabel) ?? null,
      sourcePublishedAt ?? null, optionalText(input.userRequest) ?? null,
      input.providerKind, providerId, providerLabel, eventAt ?? null, nowMs, nowMs, nowMs,
      idempotencyKey ?? null, contentHash, eventKey ?? null
    )
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, to_status, outcome, decided_by_kind, decided_by, decided_at
      ) values (?, 'submit', 'pending_gate', 'submitted', ?, ?, ?)`
    ).run(id, DECIDED_BY_KIND[input.providerKind], providerId, nowMs)
    const insertDedupe = database.prepare(
      'insert into we_media_candidate_dedupe (key, kind, candidate_id, created_at) values (?, ?, ?, ?)'
    )
    for (const entry of dedupeKeys) insertDedupe.run(entry.key, entry.kind, id, nowMs)
    database.exec('commit')
    return Object.freeze({
      ok: true,
      candidate: Object.freeze({ id, status: 'pending_gate' as const }),
      idempotent: false
    })
  } catch (error) {
    database.exec('rollback')
    // 同键并发：回滚后若已有别的候选占住该键，就按幂等命中返回已有候选（不新建、不写 decision）。
    const hit = dedupeHitOf()
    if (hit !== undefined) return hit
    throw error
  }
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
    ).run(input.candidateId, input.reason ?? null, input.decidedByKind ?? 'system', input.decidedBy ?? 'system', nowMs)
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
  content_hash: string
}>

function enrichInvalid(detail: string): CandidateEnrichResult {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

/**
 * 候选来源同步的窄写口（§13）：按 idempotencyKey/sourceRef 定位，仅 pending_gate/pooled 且未 picked 时
 * 补写 title/text/sourceLabel/eventAt/contentHash；不改 id/状态/decision/初读占用；无变化不写。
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
  if (input.sourceLabel !== undefined && (typeof input.sourceLabel !== 'string' || input.sourceLabel.trim() === '')) {
    return enrichInvalid('sourceLabel')
  }
  if (input.eventAt !== undefined && (typeof input.eventAt !== 'number' || !Number.isFinite(input.eventAt))) {
    return enrichInvalid('eventAt')
  }
  if (input.text === undefined && input.title === undefined && input.sourceLabel === undefined && input.eventAt === undefined) {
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
              picked_post_id, content_hash
         from we_media_candidate
        where ${clauses.join(' and ')}
        order by created_at asc, id asc limit 1`
    ).get(...values) as EnrichRow | undefined
    if (row === undefined) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-found' })
    }
    if ((row.status !== 'pending_gate' && row.status !== 'pooled') || row.picked_post_id !== null) {
      database.exec('commit')
      return Object.freeze({ ok: false, reason: 'not-enrichable', currentStatus: row.status })
    }
    const nextText = input.text ?? row.text
    const nextTitle = input.title !== undefined ? input.title.trim() : row.title
    const nextSourceLabel = input.sourceLabel !== undefined ? input.sourceLabel.trim() : row.source_label
    const nextEventAt = input.eventAt !== undefined ? input.eventAt : row.event_at
    const nextHash = contentHashFrom({
      pool: row.pool,
      contentKind: row.content_kind,
      text: nextText,
      title: nextTitle,
      url: row.url,
      imageRef: row.image_ref,
      sourceKind: row.source_kind,
      sourceRef: row.source_ref,
      sourceLabel: nextSourceLabel,
      userRequest: row.user_request,
      providerKind: row.provider_kind,
      providerId: row.provider_id
    })
    const unchanged = nextText === row.text && nextTitle === row.title
      && nextSourceLabel === row.source_label && nextEventAt === row.event_at && nextHash === row.content_hash
    if (unchanged) {
      database.exec('commit')
      return Object.freeze({ ok: true, id: row.id, updated: false })
    }
    database.prepare(
      `update we_media_candidate
          set text = ?, title = ?, source_label = ?, event_at = ?, content_hash = ?, updated_at = ?
        where id = ? and status in ('pending_gate','pooled') and picked_post_id is null`
    ).run(nextText, nextTitle, nextSourceLabel, nextEventAt, nextHash, nowMs, row.id)
    database.exec('commit')
    return Object.freeze({ ok: true, id: row.id, updated: true })
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}
