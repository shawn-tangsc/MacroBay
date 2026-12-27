import {
  postGenerationRunner,
  type PostGenerationRequest,
  type PostGenerationRunner,
  type PostGenerationGateConclusion,
  type PostGenerationSeedCandidate
} from '@platform/ai/agent/capabilities/postGeneration'

import type { CandidateToolPort } from './candidateToolPorts'
import type { PickedCandidateSource } from '../store/candidatePick'
import { currentPostCandidateSourceReadPort, type PostCandidateSourceHotTopicItem } from '../contracts/candidateSourcePort'
import {
  currentPostAnalysisEvidenceReader,
  isInternalAnalysisSourceRef,
  type PostAnalysisEvidence
} from '../contracts/postAnalysisEvidence'
import type { PostGenerationSeedCandidateWithSource } from '../contracts/postGenerationSeedSource'
import type { PostGenerationRequestWithFrozenEvidence } from '../workflow/postGenerationFrozenEvidence'
import { analysisEvidenceUnavailableOf } from '../evidence/postAnalysisEvidenceReader'
import {
  SNAKE_STREAM_ACTOR, appendWeMediaStreamLine, shortTitleOf, startSourceTextOf
} from './streamLines'
import { analysisRunRefsOfSeriesRef } from './internalAnalysisFamily'

export type CandidateOrderStartInput = Readonly<{
  port: CandidateToolPort
  candidates: readonly PickedCandidateSource[]
  /** 起单失败回调（按钮路径恢复 pass；直起单无 pass）。 */
  rollback: () => void
  readerMessage?: string
  runner?: PostGenerationRunner
  /** §9.14 频道 A 原始素材：originKind='reader'、不调候选簿记、seed 标 origin:'channel'。 */
  origin?: 'candidate' | 'channel'
  /** 频道 A 在编行 originRef（素材 itemId 优先、URL 其次；缺省用单号）。 */
  originRef?: string
  /** §9.18 起单触发（按分/右键/频道），只用于流水行署名后的来源标注。 */
  trigger?: 'score' | 'user' | 'channel'
}>

export type CandidateOrderStartResult =
  | Readonly<{ ok: true; workKey: string; pickedCandidateIds: readonly string[] }>
  | Readonly<{ ok: false; reason: 'start-failed' | 'refused'; detail: string }>

function hotTopicSnapshotOf(
  slug: string,
  item: PostCandidateSourceHotTopicItem,
  capturedAt: string
): Readonly<{
  slug: string
  rank?: number
  discussingCount?: number
  rankDelta?: number
  discussingDelta?: number
  rising?: boolean
  capturedAt?: string
}> {
  return Object.freeze({
    slug,
    ...(item.rank === undefined || !Number.isFinite(item.rank) ? {} : { rank: item.rank }),
    ...(item.discussingCount === undefined || !Number.isFinite(item.discussingCount) ? {} : { discussingCount: item.discussingCount }),
    ...(item.rankDelta === undefined || !Number.isFinite(item.rankDelta) ? {} : { rankDelta: item.rankDelta }),
    ...(item.discussingDelta === undefined || !Number.isFinite(item.discussingDelta) ? {} : { discussingDelta: item.discussingDelta }),
    ...(item.rising === undefined ? {} : { rising: item.rising }),
    ...(capturedAt === '' ? {} : { capturedAt })
  })
}

/** §9.11：只有选中了热点候选才读当前榜（available 且非 stale 才给快照；不可核不出现、不编）。 */
async function hotTopicSnapshotsOf(
  candidates: readonly Readonly<{ sourceRef?: string }>[]
): Promise<ReadonlyMap<string, ReturnType<typeof hotTopicSnapshotOf>>> {
  const slugs = new Set<string>()
  for (const candidate of candidates) {
    const ref = candidate.sourceRef
    if (ref !== undefined && ref.startsWith('square-hot-topic:')) slugs.add(ref.slice('square-hot-topic:'.length))
  }
  const result = new Map<string, ReturnType<typeof hotTopicSnapshotOf>>()
  if (slugs.size === 0) return result
  const sourcePort = currentPostCandidateSourceReadPort()
  if (sourcePort === undefined || typeof sourcePort.readHotTopicBoard !== 'function') return result
  let board: Awaited<ReturnType<NonNullable<typeof sourcePort.readHotTopicBoard>>>
  try {
    board = await sourcePort.readHotTopicBoard()
  } catch {
    return result
  }
  if (board.state !== 'available' || board.stale === true) return result
  for (const slug of slugs) {
    const item = board.items.find((entry) => entry.slug === slug)
    if (item !== undefined) result.set(slug, hotTopicSnapshotOf(slug, item, board.capturedAt))
  }
  return result
}

function failure(detail: string): CandidateOrderStartResult {
  return Object.freeze({ ok: false, reason: 'start-failed', detail })
}

class OrderRefusedError extends Error {
  readonly detail: string
  constructor(detail: string) {
    super(detail)
    this.detail = detail
  }
}

/**
 * 两条起单入口共用（§9.9/§9.11/§9.12）：按钮挑选（带 pass）与候选卡右键直起单（无 pass）。
 * 只负责从已 picked 的候选到 runner 起单、onStart 开在编行/关联、失败回滚与结束收口。
 */
export async function startCandidateOrder(input: CandidateOrderStartInput): Promise<CandidateOrderStartResult> {
  const { port, candidates, rollback } = input
  const primary = candidates.find((candidate) => candidate.role === 'primary')
  if (primary === undefined) {
    rollback()
    return failure('primary-missing')
  }
  const runner = input.runner ?? postGenerationRunner()
  if (runner === undefined) {
    rollback()
    return failure('runner-not-wired')
  }
  const realCandidates = candidates.filter((candidate) => !candidate.id.startsWith('channel:'))
  const candidateIds = realCandidates.map((candidate) => candidate.id)
  const channelPrimary = input.origin === 'channel' || primary.id.startsWith('channel:')
  const hotSnapshots = await hotTopicSnapshotsOf(candidates)
  // §9.45.4：开单时按内部来源的 sourceRef 各调证据读口一次；结果只作素材单专属冻结证据。
  const evidenceReader = currentPostAnalysisEvidenceReader()
  const evidenceByRef = new Map<string, PostAnalysisEvidence>()
  for (const candidate of candidates) {
    if (candidate.sourceKind !== 'analysis' || !isInternalAnalysisSourceRef(candidate.sourceRef)) continue
    const sourceRef = candidate.sourceRef!
    const seriesRefs = analysisRunRefsOfSeriesRef(sourceRef)
    const refs = seriesRefs.length > 0 ? seriesRefs : [sourceRef]
    for (const ref of refs) {
      if (evidenceByRef.has(ref)) continue
      let evidence: PostAnalysisEvidence
      if (evidenceReader === undefined) {
        evidence = analysisEvidenceUnavailableOf(ref)
      } else {
        try {
          evidence = await evidenceReader(ref)
        } catch {
          evidence = analysisEvidenceUnavailableOf(ref)
        }
      }
      evidenceByRef.set(ref, evidence)
    }
  }
  const frozenAnalysisEvidence = Object.freeze([...evidenceByRef.values()])
  const gateOf = (candidateId: string): PostGenerationGateConclusion | undefined => {
    if (channelPrimary || candidateId.startsWith('channel:')) return undefined
    return port.candidateGateConclusion(candidateId) as PostGenerationGateConclusion | undefined
  }
  const seedCandidates: readonly PostGenerationSeedCandidate[] = candidates.map((candidate) => {
    const gate = gateOf(candidate.id)
    const isChannelSeed = input.origin === 'channel' || candidate.id.startsWith('channel:')
    const seed: PostGenerationSeedCandidateWithSource = Object.freeze({
      candidateId: candidate.id,
      pool: candidate.pool,
      role: candidate.role,
      text: candidate.text,
      ...(candidate.title === undefined ? {} : { title: candidate.title }),
      ...(candidate.url === undefined ? {} : { url: candidate.url }),
      ...(candidate.userRequest === undefined ? {} : { userRequest: candidate.userRequest }),
      sourceKind: candidate.sourceKind,
      ...(candidate.sourceRef === undefined ? {} : { sourceRef: candidate.sourceRef }),
      ...(candidate.sourceLabel === undefined ? {} : { sourceLabel: candidate.sourceLabel }),
      ...(candidate.providerLabel === undefined ? {} : { providerLabel: candidate.providerLabel }),
      ...(isChannelSeed ? { origin: 'channel' as const } : {}),
      ...(gate === undefined ? {} : { gateConclusion: gate }),
      ...(candidate.sourceRef !== undefined && candidate.sourceRef.startsWith('square-hot-topic:')
        ? (() => {
            const snapshot = hotSnapshots.get(candidate.sourceRef!.slice('square-hot-topic:'.length))
            return snapshot === undefined ? {} : { hotTopicSnapshot: snapshot }
          })()
        : {})
    })
    return seed as PostGenerationSeedCandidate
  })
  const body = primary.text
  const textEmpty = body.trim() === ''
  const source: NonNullable<PostGenerationRequest['source']> =
    primary.sourceKind === 'news' ? 'news' : primary.sourceKind === 'external' || textEmpty ? 'external' : 'quoted'
  const itemId = primary.sourceKind === 'news' ? primary.sourceRef : undefined
  const publishedAt = primary.sourcePublishedAt === undefined ? undefined : new Date(primary.sourcePublishedAt).toISOString()
  const request: PostGenerationRequestWithFrozenEvidence = {
    originPool: primary.pool,
    title: primary.title ?? '',
    body: textEmpty ? '' : body,
    ...(primary.url === undefined ? {} : { url: primary.url }),
    source,
    ...(itemId === undefined ? {} : { itemId }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(input.readerMessage === undefined ? {} : { readerMessage: input.readerMessage }),
    seedCandidates,
    ...(frozenAnalysisEvidence.length === 0 ? {} : { frozenAnalysisEvidence })
  }

  let resolveStart: ((workKey: string) => void) | undefined
  let rejectStart: ((error: unknown) => void) | undefined
  const startSignal = new Promise<string>((resolve, reject) => {
    resolveStart = resolve
    rejectStart = reject
  })
  let workKey: string | undefined
  const onStart = (key: string): void => {
    try {
      if (channelPrimary) {
        port.openPostForCandidate({ id: key, originRef: input.originRef ?? key, originKind: 'reader' })
      } else {
        port.openPostForCandidate({ id: key, originRef: primary.id })
        port.attachPickedPost({ postId: key, candidateIds })
      }
      workKey = key
      appendWeMediaStreamLine({
        actorKey: SNAKE_STREAM_ACTOR,
        actionKey: 'start',
        resultKey: 'start',
        resultParams: {
          title: shortTitleOf(primary.title ?? primary.text),
          source: startSourceTextOf(input.trigger ?? (channelPrimary ? 'channel' : 'score'))
        }
      })
      resolveStart?.(key)
    } catch (error) {
      rejectStart?.(error)
    }
  }
  let running: Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>
  try {
    running = runner({ ...request, onStart })
  } catch (error) {
    rollback()
    return failure(error instanceof Error ? error.message : String(error))
  }
  running.then((result) => {
    if (workKey === undefined) {
      if (result.ok && result.seconds === 0 && result.detail.trim() !== '') {
        rejectStart?.(new OrderRefusedError(result.detail))
      } else {
        rejectStart?.(new Error(result.detail.trim() !== '' ? result.detail : 'runner-finished-before-start'))
      }
      return
    }
    // 无成帖结束：在编订单行移出 drafting 落 discarded → not-published，候选按当前有效期回池。
    port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
    if (!channelPrimary) port.releasePickedCandidatesByPost(workKey)
  }, (error: unknown) => {
    if (workKey === undefined) {
      rejectStart?.(error)
      return
    }
    port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
    if (!channelPrimary) port.releasePickedCandidatesByPost(workKey)
  })
  try {
    const startedKey = await startSignal
    return Object.freeze({ ok: true, workKey: startedKey, pickedCandidateIds: candidateIds })
  } catch (error) {
    rollback()
    if (error instanceof OrderRefusedError) {
      return Object.freeze({ ok: false, reason: 'refused' as const, detail: error.detail })
    }
    return failure(error instanceof Error ? error.message : String(error))
  }
}
