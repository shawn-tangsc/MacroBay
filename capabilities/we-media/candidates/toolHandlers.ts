import type { CandidateContentKind, CandidatePool, CandidateSourceKind } from '../contracts/candidate'
import type { CandidateDecisionOutcome, CandidateSubmitResult } from '../contracts/candidateWrite'
import { currentCandidateToolPort } from './candidateToolPorts'

export type CandidateToolContext = Readonly<{ agentId?: string; agentSessionId?: string }>

function recordOf(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

/** 工具入参里的时刻可以是毫秒数或 ISO 字符串；解析不到返回 undefined（不猜现在）。 */
function timeValue(value: unknown): number | undefined {
  if (finiteNumber(value) !== undefined) return finiteNumber(value)
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Date.parse(value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

const CONTENT_KINDS = new Set<CandidateContentKind>(['text', 'image', 'link'])
const POOLS = new Set<CandidatePool>(['material', 'view'])
const SOURCE_KINDS = new Set<CandidateSourceKind>(['news', 'analysis', 'published', 'external', 'user', 'unknown'])

/** MCP/工具形状错误统一返回不落库，不猜字段。 */
export function toolShapeError(detail: string): Readonly<{ ok: false; reason: 'invalid-shape'; detail: string }> {
  return Object.freeze({ ok: false, reason: 'invalid-shape', detail })
}

export async function handleSubmitPostCandidate(
  raw: unknown,
  context: CandidateToolContext = {}
): Promise<unknown> {
  const input = recordOf(raw)
  const pool = input.pool
  const contentKind = input.contentKind
  if (typeof pool !== 'string' || !POOLS.has(pool as CandidatePool)) return toolShapeError('pool')
  if (typeof contentKind !== 'string' || !CONTENT_KINDS.has(contentKind as CandidateContentKind)) return toolShapeError('contentKind')
  const text = typeof input.text === 'string' ? input.text : ''
  const imageUrl = textOf(input.imageUrl)
  const imageRef = optionalString(input.imageRef)
  const url = textOf(input.url) ?? (contentKind === 'image' ? imageUrl : undefined)
  if (contentKind === 'image' && imageUrl === undefined && imageRef === undefined && text.trim() === '') return toolShapeError('imageUrl-or-text')
  const sourceKind = typeof input.sourceKind === 'string' ? input.sourceKind : 'unknown'
  if (!SOURCE_KINDS.has(sourceKind as CandidateSourceKind)) return toolShapeError('sourceKind')
  // 提交方是调用方声明值（MCP 拿不到调用者身份）：优先 submittedBy/submittedByLabel，兼容旧 providerId。
  const providerId = textOf(input.submittedBy) ?? textOf(input.providerId) ?? textOf(context.agentId) ?? 'agent'
  const providerLabel = textOf(input.submittedByLabel) ?? textOf(input.providerLabel) ?? providerId
  const imageFailed = contentKind === 'image' && imageUrl !== undefined
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const result: CandidateSubmitResult = port.submitCandidate({
    pool: pool as CandidatePool,
    contentKind: contentKind as CandidateContentKind,
    text,
    ...(optionalString(input.title) === undefined ? {} : { title: optionalString(input.title)! }),
    ...(url === undefined ? {} : { url }),
    ...(imageUrl === undefined ? {} : { imageState: 'failed' as const, imageError: 'image-download-not-wired' }),
    ...(imageRef === undefined ? {} : { imageRef, imageState: imageUrl === undefined ? 'stored' as const : 'failed' as const }),
    sourceKind: sourceKind as CandidateSourceKind,
    ...(optionalString(input.sourceRef) === undefined ? {} : { sourceRef: optionalString(input.sourceRef)! }),
    ...(optionalString(input.sourceLabel) === undefined ? {} : { sourceLabel: optionalString(input.sourceLabel)! }),
    ...(timeValue(input.sourcePublishedAt) === undefined ? {} : { sourcePublishedAt: timeValue(input.sourcePublishedAt)! }),
    ...(optionalString(input.userRequest) === undefined ? {} : { userRequest: optionalString(input.userRequest)! }),
    providerKind: 'agent',
    providerId,
    providerLabel,
    ...(timeValue(input.eventAt) === undefined ? {} : { eventAt: timeValue(input.eventAt)! }),
    ...(optionalString(input.idempotencyKey) === undefined ? {} : { idempotencyKey: optionalString(input.idempotencyKey)! })
  })
  if (!result.ok) return result
  return Object.freeze({
    ok: true,
    candidateId: result.candidate.id,
    status: result.candidate.status,
    idempotent: result.idempotent,
    ...(imageFailed ? { imageState: 'failed', imageError: 'image-download-not-wired' } : {})
  })
}

export async function handleGetPostCandidate(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const candidate = port.candidateDetail(candidateId)
  return candidate === null
    ? Object.freeze({ ok: false, reason: 'not-found' })
    : Object.freeze({ ok: true, candidate })
}

export async function handleReadPostCandidate(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  const sessionId = textOf(input.gateSessionId) ?? textOf(input.sessionId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  if (sessionId === undefined) return toolShapeError('gateSessionId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const candidate = port.candidateDetail(candidateId)
  if (candidate === null) return Object.freeze({ ok: false, reason: 'not-found' })
  const gate = port.gateStateOf(candidateId)
  if (gate === undefined) return Object.freeze({ ok: false, reason: 'not-found' })
  if (gate.status !== 'pending_gate') {
    return Object.freeze({ ok: false, reason: 'conflict', currentStatus: gate.status })
  }
  if (gate.gateSessionId !== sessionId) {
    return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: gate.status })
  }
  const image = candidate.imageState === 'stored'
    ? { state: 'unavailable', reason: 'image-channel-not-wired' }
    : candidate.imageState === 'failed'
      ? { state: 'unavailable', reason: candidate.imageError ?? 'image-unavailable' }
      : { state: 'none' }
  const link = candidate.url === undefined
    ? { state: 'none' }
    : { state: 'unavailable', reason: 'link-read-not-wired' }
  return Object.freeze({
    ok: true,
    candidate: {
      id: candidate.id,
      pool: candidate.pool,
      contentKind: candidate.contentKind,
      text: candidate.text,
      ...(candidate.title === undefined ? {} : { title: candidate.title }),
      ...(candidate.url === undefined ? {} : { url: candidate.url }),
      ...(candidate.imageRef === undefined ? {} : { imageRef: candidate.imageRef }),
      imageState: candidate.imageState,
      ...(candidate.imageError === undefined ? {} : { imageError: candidate.imageError }),
      sourceKind: candidate.sourceKind,
      ...(candidate.sourceRef === undefined ? {} : { sourceRef: candidate.sourceRef }),
      ...(candidate.sourceLabel === undefined ? {} : { sourceLabel: candidate.sourceLabel }),
      sourceState: candidate.sourceState,
      ...(candidate.sourcePublishedAt === undefined ? {} : { sourcePublishedAt: candidate.sourcePublishedAt }),
      ...(candidate.userRequest === undefined ? {} : { userRequest: candidate.userRequest }),
      providerKind: candidate.providerKind,
      providerLabel: candidate.providerLabel,
      enteredAt: candidate.enteredAt,
      ...(candidate.eventAt === undefined ? {} : { eventAt: candidate.eventAt }),
      status: candidate.status,
      ...(candidate.statusReason === undefined ? {} : { statusReason: candidate.statusReason }),
      validityState: candidate.validityState,
      ...(candidate.validUntil === undefined ? {} : { validUntil: candidate.validUntil }),
      ...(candidate.judgedAt === undefined ? {} : { judgedAt: candidate.judgedAt })
    },
    read: { text: candidate.text.trim() !== '' ? 'available' : 'empty', image, link }
  })
}

export async function handleDecidePostCandidate(
  raw: unknown,
  _context: CandidateToolContext = {}
): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  const sessionId = textOf(input.gateSessionId) ?? textOf(input.sessionId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  if (sessionId === undefined) return toolShapeError('gateSessionId')
  const outcome = input.outcome
  if (outcome !== 'accept' && outcome !== 'reject' && outcome !== 'failed') return toolShapeError('outcome')
  const canWrite = input.canWrite === 'writable' || input.canWrite === 'unwritable' ? input.canWrite : undefined
  const validityKind = input.validityKind === 'duration' || input.validityKind === 'until_next_release' || input.validityKind === 'none'
    ? input.validityKind
    : undefined
  const validityHours = finiteNumber(input.validityHours)
  const validUntil = timeValue(input.validUntil)
  const reason = optionalString(input.reason)
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.decideCandidate({
    candidateId,
    sessionId,
    outcome: outcome as CandidateDecisionOutcome,
    ...(canWrite === undefined ? {} : { canWrite }),
    ...(validityKind === undefined ? {} : { validityKind }),
    ...(validityHours === undefined ? {} : { validityHours }),
    ...(validUntil === undefined ? {} : { validUntil }),
    ...(reason === undefined ? {} : { reason }),
    // 工具只放进巳蛇白名单；记录署名固定 zodiac-snake，不由工具入参改。
    decidedBy: 'zodiac-snake'
  })
}

export async function handleRetryPostCandidate(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.retryCandidate({
    candidateId,
    ...(optionalString(input.reason) === undefined ? {} : { reason: optionalString(input.reason)! }),
    decidedBy: 'zodiac-snake'
  })
}
