import type { CandidateContentKind, CandidatePool, CandidateProviderKind, CandidateSourceKind } from '../contracts/candidate'
import type { CandidateReadContext } from '../contracts/candidate'
import {
  CANDIDATE_CONTEXT_SECTIONS,
  type CandidateContextInput,
  type CandidateContextSection
} from '../contracts/candidateContext'
import type { PostCandidateSourceHotTopicBoard } from '../contracts/candidateSourcePort'
import type { CandidateDecisionOutcome, CandidateSubmitResult } from '../contracts/candidateWrite'
import {
  currentPostAnalysisEvidenceReader,
  isInternalAnalysisSourceRef,
  type PostAnalysisEvidence
} from '../contracts/postAnalysisEvidence'
import { currentCandidateMediaPort } from './candidateMedia'
import { currentCandidateToolPort } from './candidateToolPorts'
import { readHotBoardForCandidates } from './candidateHotBoard'
import { logUnresolvedCandidateProvider, resolveCandidateProvider } from './providerIdentity'
import { analysisRunRefsOfSeriesRef } from './internalAnalysisFamily'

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

function readContextOf(hotBoard: PostCandidateSourceHotTopicBoard): CandidateReadContext {
  return { hotBoard }
}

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
  const providerKind: CandidateProviderKind = input.providerKind === 'user' ? 'user' : 'agent'
  // 提交方是调用方声明值（MCP 拿不到调用者身份）：按名册解析显示名，解析不到原样记声明值 + 审计日志。
  const submittedByLabel = textOf(input.submittedByLabel) ?? textOf(input.providerLabel)
  const declaredBy = textOf(input.submittedBy) ?? textOf(input.providerId)
  const provider = resolveCandidateProvider({
    providerKind,
    ...(declaredBy === undefined ? {} : { submittedBy: declaredBy }),
    ...(submittedByLabel === undefined ? {} : { submittedByLabel }),
    ...(textOf(context.agentId) === undefined ? {} : { fallbackContextAgentId: textOf(context.agentId)! })
  })
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  let resolvedImageRef = imageRef
  let imageState: 'none' | 'stored' | 'failed' = imageRef === undefined ? 'none' : 'stored'
  let imageError: string | undefined
  if (contentKind === 'image' && imageUrl !== undefined) {
    const media = currentCandidateMediaPort()
    if (media === undefined) {
      imageState = 'failed'
      imageError = 'image-channel-not-wired'
      resolvedImageRef = undefined
    } else {
      let downloaded: Awaited<ReturnType<typeof media.downloadImage>>
      try {
        downloaded = await media.downloadImage(imageUrl)
      } catch {
        downloaded = { state: 'failed', reasonCode: 'image-read-failed' }
      }
      if (downloaded.state === 'stored') {
        resolvedImageRef = downloaded.fileRef
        imageState = 'stored'
        imageError = undefined
      } else {
        resolvedImageRef = undefined
        imageState = 'failed'
        imageError = downloaded.reasonCode
      }
    }
  }
  const result: CandidateSubmitResult = port.submitCandidate({
    pool: pool as CandidatePool,
    contentKind: contentKind as CandidateContentKind,
    text,
    ...(optionalString(input.title) === undefined ? {} : { title: optionalString(input.title)! }),
    ...(url === undefined ? {} : { url }),
    ...(resolvedImageRef === undefined ? {} : { imageRef: resolvedImageRef }),
    ...(imageState === 'none' ? {} : { imageState }),
    ...(imageError === undefined ? {} : { imageError }),
    sourceKind: sourceKind as CandidateSourceKind,
    ...(optionalString(input.sourceRef) === undefined ? {} : { sourceRef: optionalString(input.sourceRef)! }),
    ...(optionalString(input.sourceLabel) === undefined ? {} : { sourceLabel: optionalString(input.sourceLabel)! }),
    ...(timeValue(input.sourcePublishedAt) === undefined ? {} : { sourcePublishedAt: timeValue(input.sourcePublishedAt)! }),
    ...(optionalString(input.userRequest) === undefined ? {} : { userRequest: optionalString(input.userRequest)! }),
    providerKind,
    providerId: provider.providerId,
    providerLabel: provider.providerLabel,
    ...(timeValue(input.eventAt) === undefined ? {} : { eventAt: timeValue(input.eventAt)! }),
    ...(optionalString(input.eventKey) === undefined ? {} : { eventKey: optionalString(input.eventKey)! }),
    ...(optionalString(input.idempotencyKey) === undefined ? {} : { idempotencyKey: optionalString(input.idempotencyKey)! })
  })
  if (!result.ok) return result
  if (!provider.resolved) {
    logUnresolvedCandidateProvider({
      declared: provider.declared,
      ...(submittedByLabel === undefined ? {} : { submittedByLabel }),
      candidateId: result.candidate.id
    })
  }
  return Object.freeze({
    ok: true,
    candidateId: result.candidate.id,
    status: result.candidate.status,
    idempotent: result.idempotent,
    ...(contentKind === 'image'
      ? {
          imageState,
          ...(resolvedImageRef === undefined ? {} : { imageRef: resolvedImageRef }),
          ...(imageError === undefined ? {} : { imageError })
        }
      : {})
  })
}

export async function handleGetPostCandidate(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const candidate = port.candidateDetail(candidateId, readContextOf(await readHotBoardForCandidates()))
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
  const hotBoard = await readHotBoardForCandidates()
  const candidate = port.candidateDetail(candidateId, readContextOf(hotBoard))
  if (candidate === null) return Object.freeze({ ok: false, reason: 'not-found' })
  const gate = port.gateStateOf(candidateId)
  if (gate === undefined) return Object.freeze({ ok: false, reason: 'not-found' })
  if (gate.status !== 'pending_gate') {
    return Object.freeze({ ok: false, reason: 'conflict', currentStatus: gate.status })
  }
  if (gate.gateSessionId !== sessionId) {
    return Object.freeze({ ok: false, reason: 'session-mismatch', currentStatus: gate.status })
  }
  // §9.36 P1 初读合并：read 直接返回同题上下文 + 当前热点榜（与 list_post_candidate_context 同源同形）。
  const contextInput: CandidateContextInput = Object.freeze({ gateSessionId: sessionId, candidateId })
  const contextResult = port.candidateContext(contextInput, readContextOf(hotBoard))
  const context = contextResult.ok ? Object.freeze({ ...contextResult, hotTopics: hotBoard }) : contextResult
  const media = currentCandidateMediaPort()
  let image: Record<string, unknown>
  let imageBlock: Readonly<{ data: string; mimeType: string }> | undefined
  if (candidate.imageState === 'stored' && candidate.imageRef !== undefined) {
    if (media === undefined) {
      image = { state: 'unavailable', reason: 'image-channel-not-wired' }
    } else {
      try {
        const read = await media.readImage(candidate.imageRef)
        if (read.state === 'ok') {
          image = { state: 'available', mimeType: read.mime, bytes: read.bytes.byteLength }
          imageBlock = { data: Buffer.from(read.bytes).toString('base64'), mimeType: read.mime }
        } else if (read.state === 'missing') {
          image = { state: 'unavailable', reason: 'image-missing' }
        } else {
          image = { state: 'unavailable', reason: read.reasonCode }
        }
      } catch {
        image = { state: 'unavailable', reason: 'image-read-failed' }
      }
    }
  } else if (candidate.imageState === 'failed') {
    image = { state: 'unavailable', reason: candidate.imageError ?? 'image-unavailable' }
  } else {
    image = { state: 'none' }
  }
  let link: Record<string, unknown>
  if (candidate.url === undefined || candidate.contentKind === 'image') {
    link = { state: 'none' }
  } else if (media === undefined) {
    link = { state: 'unavailable', reason: 'link-read-not-wired' }
  } else {
    try {
      const read = await media.readLink(candidate.url)
      link = read.state === 'available'
        ? {
            state: 'available',
            url: read.url,
            ...(read.title === undefined ? {} : { title: read.title }),
            text: read.text,
            contentType: read.contentType,
            bytes: read.bytes,
            truncated: read.truncated
          }
        : { state: 'unavailable', reason: read.failureCode }
    } catch {
      link = { state: 'unavailable', reason: 'link-read-failed' }
    }
  }
  const envelope = Object.freeze({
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
    read: { text: candidate.text.trim() !== '' ? 'available' : 'empty', image, link },
    ...(await analysisEvidenceOf(candidate.sourceKind, candidate.sourceRef)),
    context
  })
  if (imageBlock === undefined) return envelope
  return {
    content: [
      { type: 'text', text: JSON.stringify(envelope) },
      { type: 'image', data: imageBlock.data, mimeType: imageBlock.mimeType }
    ],
    structuredContent: envelope
  }
}

/**
 * §9.45.4：内部分析四来源候选追加只读证据（同一证据读口；不写候选表、不上屏）。
 * 热点候选也标 sourceKind='analysis'，但以 square-hot-topic: 开头，不在这里误读。
 */
async function analysisEvidenceOf(
  sourceKind: string,
  sourceRef: string | undefined
): Promise<Readonly<{ analysisEvidence?: PostAnalysisEvidence; analysisEvidenceSeries?: readonly PostAnalysisEvidence[] }>> {
  if (sourceKind !== 'analysis' || !isInternalAnalysisSourceRef(sourceRef) || sourceRef === undefined) return {}
  const reader = currentPostAnalysisEvidenceReader()
  const unavailable = (ref: string): PostAnalysisEvidence => Object.freeze({
    sourceRef: ref, status: 'unavailable' as const, reason: 'archive-unavailable' as const,
    title: null, publishedAt: null, fetchedAt: new Date().toISOString(), content: null, data: null
  })
  const seriesRefs = analysisRunRefsOfSeriesRef(sourceRef)
  if (seriesRefs.length > 0) {
    const items: PostAnalysisEvidence[] = []
    for (const ref of seriesRefs) {
      if (reader === undefined) { items.push(unavailable(ref)); continue }
      try {
        items.push(await reader(ref))
      } catch {
        items.push(unavailable(ref))
      }
    }
    return Object.freeze({
      analysisEvidence: items[items.length - 1] ?? unavailable(sourceRef),
      analysisEvidenceSeries: Object.freeze(items)
    })
  }
  if (reader === undefined) {
    return { analysisEvidence: unavailable(sourceRef) }
  }
  try {
    return { analysisEvidence: await reader(sourceRef) }
  } catch {
    return { analysisEvidence: unavailable(sourceRef) }
  }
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
  const timingUntil = input.timingUntil === undefined ? undefined : timeValue(input.timingUntil)
  if (input.timingUntil !== undefined && timingUntil === undefined) return toolShapeError('timingUntil')
  const reason = optionalString(input.reason)
  const duplicateOf = textOf(input.duplicateOf)
  const supersedesId = textOf(input.supersedesId)
  if (input.duplicateOf !== undefined && duplicateOf === undefined) return toolShapeError('duplicateOf')
  if (input.supersedesId !== undefined && supersedesId === undefined) return toolShapeError('supersedesId')
  if (input.score !== undefined && (input.score === null || typeof input.score !== 'object' || Array.isArray(input.score))) {
    return toolShapeError('score')
  }
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const hotBoard = outcome === 'accept' ? await readHotBoardForCandidates() : undefined
  return port.decideCandidate({
    candidateId,
    sessionId,
    outcome: outcome as CandidateDecisionOutcome,
    ...(canWrite === undefined ? {} : { canWrite }),
    ...(validityKind === undefined ? {} : { validityKind }),
    ...(validityHours === undefined ? {} : { validityHours }),
    ...(validUntil === undefined ? {} : { validUntil }),
    ...(timingUntil === undefined ? {} : { timingUntil }),
    ...(reason === undefined ? {} : { reason }),
    ...(duplicateOf === undefined ? {} : { duplicateOf }),
    ...(supersedesId === undefined ? {} : { supersedesId }),
    ...(input.score === undefined ? {} : { score: input.score }),
    ...(input.timelinessKind === undefined ? {} : { timelinessKind: input.timelinessKind }),
    ...(input.timelinessAnchorAt === undefined ? {} : { timelinessAnchorAt: input.timelinessAnchorAt }),
    ...(hotBoard === undefined ? {} : { hotBoard }),
    // 工具只放进巳蛇白名单；记录署名固定 zodiac-snake，不由工具入参改。
    decidedBy: 'zodiac-snake'
  })
}

export async function handleRetryPostCandidate(
  raw: unknown,
  context: CandidateToolContext = {}
): Promise<unknown> {
  const input = recordOf(raw)
  const candidateId = textOf(input.candidateId)
  if (candidateId === undefined) return toolShapeError('candidateId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  // 重试归属：调用方声明（与提交同一套声明；名册解析显示名，解析不到原样记声明值 + 审计）；
  // 拿不到声明/平台身份时如实记 system，不冒充 user 或巳蛇。
  const declaredBy = textOf(input.submittedBy) ?? textOf(input.providerId) ?? textOf(context.agentId)
  const submittedByLabel = textOf(input.submittedByLabel) ?? textOf(input.providerLabel)
  const provider = declaredBy === undefined
    ? undefined
    : resolveCandidateProvider({
        providerKind: 'agent',
        submittedBy: declaredBy,
        ...(submittedByLabel === undefined ? {} : { submittedByLabel })
      })
  const result = port.retryCandidate({
    candidateId,
    ...(optionalString(input.reason) === undefined ? {} : { reason: optionalString(input.reason)! }),
    decidedBy: provider === undefined ? 'system' : provider.providerLabel,
    decidedByKind: provider === undefined ? 'system' : 'agent'
  })
  if (result.ok && provider !== undefined && !provider.resolved) {
    logUnresolvedCandidateProvider({
      declared: provider.declared,
      ...(submittedByLabel === undefined ? {} : { submittedByLabel }),
      candidateId
    })
  }
  return result
}

/** `score_post_candidates({ scoreBatchId, scores })`（§9.13.5）：补评批次一次性交分。 */
export async function handleScorePostCandidates(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const scoreBatchId = textOf(input.scoreBatchId)
  if (scoreBatchId === undefined) return toolShapeError('scoreBatchId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.scoreCandidatesByBatch({ batchId: scoreBatchId, scores: input.scores })
}

/** `review_post_candidate_timeliness({ scoreBatchId, verdicts })`（§9.17.5）：一次性时效复评写回。 */
export async function handleReviewPostCandidateTimeliness(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const scoreBatchId = textOf(input.scoreBatchId)
  if (scoreBatchId === undefined) return toolShapeError('scoreBatchId')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.reviewCandidatesByBatch({ batchId: scoreBatchId, verdicts: input.verdicts })
}

/** `list_post_candidate_context`（§9.10.1）：初评（gateSessionId+candidateId）只读同题上下文。 */
export async function handleListPostCandidateContext(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const gateSessionId = textOf(input.gateSessionId) ?? textOf(input.sessionId)
  const candidateId = textOf(input.candidateId)
  let section: CandidateContextSection | undefined
  if (input.section !== undefined) {
    if (typeof input.section !== 'string' || !(CANDIDATE_CONTEXT_SECTIONS as readonly string[]).includes(input.section)) {
      return toolShapeError('section')
    }
    section = input.section as CandidateContextSection
  }
  let cursor: string | undefined
  if (input.cursor !== undefined) {
    if (typeof input.cursor !== 'string' || input.cursor === '') return toolShapeError('cursor')
    cursor = input.cursor
  }
  let limit: number | undefined
  if (input.limit !== undefined) {
    if (typeof input.limit !== 'number' || !Number.isFinite(input.limit)) return toolShapeError('limit')
    limit = input.limit
  }
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  const contextInput: CandidateContextInput = Object.freeze({
    ...(gateSessionId === undefined ? {} : { gateSessionId }),
    ...(candidateId === undefined ? {} : { candidateId }),
    ...(section === undefined ? {} : { section }),
    ...(cursor === undefined ? {} : { cursor }),
    ...(limit === undefined ? {} : { limit })
  })
  const hotBoard = await readHotBoardForCandidates()
  const result = port.candidateContext(contextInput, readContextOf(hotBoard))
  if (!result.ok) return result
  return Object.freeze({ ...result, hotTopics: hotBoard })
}
