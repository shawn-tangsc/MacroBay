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
  CandidateSubmitResult,
  CandidateSupersedeResult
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

type DecisionRow = {
  id: string
  pool: string
  status: CandidateStatus
  gate_session_id: string | null
  can_write: string
  valid_until: number | null
  content_kind: string
  text: string
  url: string | null
  image_ref: string | null
  image_state: string
}

function readDecisionRow(database: DatabaseSync, id: string): DecisionRow | undefined {
  return database.prepare(
    `select id, pool, status, gate_session_id, can_write, valid_until,
            content_kind, text, url, image_ref, image_state
       from we_media_candidate where id = ?`
  ).get(id) as DecisionRow | undefined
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
  input: CandidateDecideInput,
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
      const status = gate.to_status === 'pooled' || gate.to_status === 'rejected' || gate.to_status === 'gate_failed'
        ? gate.to_status
        : undefined
      if (status === undefined) return Object.freeze({ ok: false, reason: 'conflict', currentStatus: row.status })
      return Object.freeze({ ok: true, status, idempotent: true })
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

    const changed = database.prepare(
      `update we_media_candidate
          set status = ?, can_write = ?, validity_kind = ?, validity_hours = ?, valid_until = ?,
              status_reason = ?, validity_reason = ?, status_by = ?, status_at = ?, judged_at = ?,
              gate_session_id = null, gate_claimed_at = null, updated_at = ?,
              duplicate_of_candidate_id = ?, supersedes_candidate_id = ?
        where id = ? and status = 'pending_gate' and gate_session_id = ?`
    ).run(
      target, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      statusReason ?? null, validityReason ?? null, input.decidedBy ?? 'zodiac-snake', nowMs, judgedAt ?? null,
      nowMs, duplicateOf ?? null, supersedesId ?? null, input.candidateId, sessionId
    )
    if (Number(changed.changes) !== 1) {
      database.exec('rollback')
      return Object.freeze({ ok: false, reason: 'conflict' })
    }
    if (supersedesId !== undefined) {
      const replaced = applySupersedeRow(database, {
        oldId: supersedesId,
        canonicalId: input.candidateId,
        reason: `被同事件新进展替换（${input.candidateId}）`,
        decidedByKind: 'agent',
        decidedBy: input.decidedBy ?? 'zodiac-snake',
        sessionId,
        nowMs
      })
      if (!replaced) return dedupeTargetInvalid(database, `supersedesId:${supersedesId}:not-pooled-writable`, 'pending_gate')
    }
    database.prepare(
      `insert into we_media_candidate_decision (
        candidate_id, kind, from_status, to_status, outcome, can_write, validity_kind, validity_hours, valid_until,
        reason, decided_by_kind, decided_by, session_id, decided_at, related_candidate_id, relation
      ) values (?, 'gate', 'pending_gate', ?, ?, ?, ?, ?, ?, ?, 'agent', ?, ?, ?, ?, ?)`
    ).run(
      input.candidateId, target, input.outcome, canWrite, validityKind, validityHours ?? null, validUntil ?? null,
      reason ?? null, input.decidedBy ?? 'zodiac-snake', sessionId, nowMs, relatedId, relation
    )
    database.exec('commit')
    return Object.freeze({ ok: true, status: target })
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
