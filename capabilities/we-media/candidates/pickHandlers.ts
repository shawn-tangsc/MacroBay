import {
  postGenerationRunner,
  type PostGenerationRequest,
  type PostGenerationSeedCandidate
} from '@platform/ai/agent/capabilities/postGeneration'

import { currentCandidateToolPort } from './candidateToolPorts'
import { currentPostCandidateSourceReadPort, type PostCandidateSourceHotTopicItem } from '../contracts/candidateSourcePort'

function recordOf(raw: unknown): Record<string, unknown> {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {}
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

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

function failure(reason: string, detail: string): Readonly<{ ok: false; reason: string; detail: string }> {
  return Object.freeze({ ok: false, reason, detail })
}

/** `list_post_candidates({ pickPass })`：凭一次性 pass 列出两池可挑候选。 */
export async function handleListPostCandidates(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const pickPass = textOf(input.pickPass)
  if (pickPass === undefined) return failure('invalid-shape', 'pickPass')
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })
  return port.pickableCandidates(pickPass)
}

/**
 * `pick_post_candidates({ pickPass, primaryMaterialId?, primaryViewId?, supplementaryMaterialIds?, readerMessage? })`：
 * 两个 primary 至少给一个（都缺 invalid-shape/primary-required）；两者都给＝material 主、view 补充；
 * 只给 primaryViewId＝观点作主内容（pool=view、role=primary），可带素材池补充。
 * 形状 → 校验 + 消耗 pass + pooled→picked（同一事务）→ 调现有 runner 走全 11 棒（不 await 整轮）；
 * onStart 拿到单号后开 candidate 来源在编行并关联 picked_post_id；
 * runner 未接线/同步抛错/未触发 onStart → 补偿回 pooled 且 pass 复位，返回 start-failed。
 * 候选原文与各自 userRequest 原话进 seedCandidates（开场词与记录）。
 */
export async function handlePickPostCandidates(raw: unknown): Promise<unknown> {
  const input = recordOf(raw)
  const pickPass = textOf(input.pickPass)
  const primaryMaterialId = textOf(input.primaryMaterialId)
  const primaryViewId = textOf(input.primaryViewId)
  if (pickPass === undefined) return failure('invalid-shape', 'pickPass')
  if (primaryMaterialId === undefined && primaryViewId === undefined) return failure('invalid-shape', 'primary-required')
  let supplementaryMaterialIds: string[] = []
  if (input.supplementaryMaterialIds !== undefined) {
    if (!Array.isArray(input.supplementaryMaterialIds)) return failure('invalid-shape', 'supplementaryMaterialIds')
    const seen = new Set<string>()
    for (const entry of input.supplementaryMaterialIds) {
      const id = textOf(entry)
      if (
        id === undefined || seen.has(id) || id === primaryMaterialId || id === primaryViewId
      ) return failure('invalid-shape', 'supplementaryMaterialIds')
      seen.add(id)
      supplementaryMaterialIds.push(id)
    }
  }
  const readerMessage = typeof input.readerMessage === 'string' && input.readerMessage !== '' ? input.readerMessage : undefined
  const port = currentCandidateToolPort()
  if (port === undefined) return Object.freeze({ ok: false, reason: 'candidates-not-wired' })

  const moved = port.pickCandidates({
    pickPass,
    ...(primaryMaterialId === undefined ? {} : { primaryMaterialId }),
    ...(supplementaryMaterialIds.length === 0 ? {} : { supplementaryMaterialIds }),
    ...(primaryViewId === undefined ? {} : { primaryViewId })
  })
  if (!moved.ok) return moved
  const candidateIds = moved.candidates.map((candidate) => candidate.id)
  const primary = moved.candidates.find((candidate) => candidate.role === 'primary')
  if (primary === undefined) {
    port.rollbackPick({ pass: pickPass, candidateIds })
    return failure('start-failed', 'primary-missing')
  }
  const runner = postGenerationRunner()
  if (runner === undefined) {
    port.rollbackPick({ pass: pickPass, candidateIds })
    return failure('start-failed', 'runner-not-wired')
  }
  const hotSnapshots = await hotTopicSnapshotsOf(moved.candidates)
  const seedCandidates: readonly PostGenerationSeedCandidate[] = moved.candidates.map((candidate) => Object.freeze({
    candidateId: candidate.id,
    pool: candidate.pool,
    role: candidate.role,
    text: candidate.text,
    ...(candidate.title === undefined ? {} : { title: candidate.title }),
    ...(candidate.url === undefined ? {} : { url: candidate.url }),
    ...(candidate.userRequest === undefined ? {} : { userRequest: candidate.userRequest }),
    ...(candidate.sourceRef !== undefined && candidate.sourceRef.startsWith('square-hot-topic:')
      ? (() => {
          const snapshot = hotSnapshots.get(candidate.sourceRef!.slice('square-hot-topic:'.length))
          return snapshot === undefined ? {} : { hotTopicSnapshot: snapshot }
        })()
      : {})
  }))
  const body = primary.text
  const textEmpty = body.trim() === ''
  const source: NonNullable<PostGenerationRequest['source']> =
    primary.sourceKind === 'news' ? 'news' : primary.sourceKind === 'external' || textEmpty ? 'external' : 'quoted'
  const itemId = primary.sourceKind === 'news' ? primary.sourceRef : undefined
  const publishedAt = primary.sourcePublishedAt === undefined ? undefined : new Date(primary.sourcePublishedAt).toISOString()
  const request: PostGenerationRequest = {
    originPool: primary.pool,
    title: primary.title ?? '',
    body: textEmpty ? '' : body,
    ...(primary.url === undefined ? {} : { url: primary.url }),
    source,
    ...(itemId === undefined ? {} : { itemId }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    ...(readerMessage === undefined ? {} : { readerMessage }),
    seedCandidates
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
      port.openPostForCandidate({ id: key, originRef: primary.id })
      port.attachPickedPost({ postId: key, candidateIds })
      workKey = key
      resolveStart?.(key)
    } catch (error) {
      rejectStart?.(error)
    }
  }
  let running: Promise<Readonly<{ ok: boolean; detail: string; seconds: number }>>
  try {
    running = runner({ ...request, onStart })
  } catch (error) {
    port.rollbackPick({ pass: pickPass, candidateIds })
    return failure('start-failed', error instanceof Error ? error.message : String(error))
  }
  running.then((result) => {
    if (workKey === undefined) {
      rejectStart?.(new Error(result.detail.trim() !== '' ? result.detail : 'runner-finished-before-start'))
      return
    }
    // 无成帖结束：在编订单行移出 drafting 落 discarded → not-published（产品口径 v16），候选按当前有效期回池。
    port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
    port.releasePickedCandidatesByPost(workKey)
  }, (error: unknown) => {
    if (workKey === undefined) {
      rejectStart?.(error)
      return
    }
    port.closePostWithoutPublish({ postId: workKey, state: 'discarded' })
    port.releasePickedCandidatesByPost(workKey)
  })
  try {
    const startedKey = await startSignal
    return Object.freeze({ ok: true, workKey: startedKey, pickedCandidateIds: candidateIds })
  } catch (error) {
    port.rollbackPick({ pass: pickPass, candidateIds })
    return failure('start-failed', error instanceof Error ? error.message : String(error))
  }
}
