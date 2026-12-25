import type { JobContext } from '@platform/jobs'
import type { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'

import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import type { ActiveBloggerCandidateRef } from '../store/candidateWithdraw'
import { BLOGGER_VALUE_DROP_REASON } from '../store/candidateWithdraw'
import type { CandidateEnrichInput, CandidateEnrichResult } from '../contracts/candidateWrite'
import {
  bloggerCandidateOf,
  newHotTopicCandidateOf,
  newsCandidateOf,
  worthyCandidateOf,
  worthyEnrichedTextOf
} from './candidateSourceMapping'
import { currentCandidateToolPort } from './candidateToolPorts'
import { requestCandidateGate } from './candidateJobPorts'
import { handleSubmitPostCandidate } from './toolHandlers'
import { syncBloggerGrowthAlerts } from './bloggerGrowthAlertSync'

type JobLog = Pick<JobContext, 'log'>
type SubmitFn = (candidate: Record<string, unknown>) => Promise<unknown> | unknown
type EnrichFn = (input: CandidateEnrichInput) => CandidateEnrichResult | undefined
type SubmitOutcome = 'added' | 'duplicate' | 'enriched' | 'skipped' | 'failed'
type Counts = Record<SubmitOutcome, number>

/** 新闻素材只取最近 24 小时内发布且已判读落库的（产品定稿 §2.10.3；可调）。 */
export const CANDIDATE_NEWS_WINDOW_MS = 24 * 60 * 60 * 1_000
/** 新上榜热点默认窗口：近 24 小时；单轮上限 50（申猴读口默认与上限同值）。 */
export const CANDIDATE_NEW_HOT_TOPIC_WINDOW_MS = 24 * 60 * 60 * 1_000
export const CANDIDATE_NEW_HOT_TOPIC_LIMIT = 50

export type CandidateSourceSyncDeps = Readonly<{
  port?: PostCandidateSourceReadPort
  submit?: SubmitFn
  /** 用例注入：候选窄写口（默认经当前候选工具端口）。 */
  enrich?: EnrichFn
  /** 用例注入：计算新闻 24h 窗口起点（默认 Date.now）。 */
  now?: () => number
  /** 用例注入：候选表里 active 且 sourceRef=x-post:* 的候选（默认经当前候选工具端口）。 */
  listActiveBloggerCandidates?: () => readonly ActiveBloggerCandidateRef[]
  /** 用例注入：按 sourceRef 撤下 active x-post 候选的唯一写口（默认经当前候选工具端口）。 */
  withdrawBloggerCandidates?: (input: Readonly<{ sourceRefs: readonly string[]; reason: string }>) => readonly string[]
  /** 用例注入：已被价值门槛撤下的 x-post 候选（keep 后恢复用；默认经当前候选工具端口）。 */
  listValueWithdrawnBloggerCandidates?: () => readonly ActiveBloggerCandidateRef[]
  /** 用例注入：价值判 keep 后恢复原候选的唯一写口（默认经当前候选工具端口）。 */
  restoreBloggerCandidates?: (input: Readonly<{ sourceRefs: readonly string[] }>) => readonly string[]
  /** 用例注入：高增速提醒唤醒（默认既有 wakeDshBotByName）。 */
  wake?: typeof wakeDshBotByName
}>

function recordOf(raw: unknown): Record<string, unknown> | undefined {
  return raw !== null && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : undefined
}

async function submitOne(
  candidate: Record<string, unknown>,
  source: string,
  submit: SubmitFn,
  log: JobLog['log']
): Promise<SubmitOutcome> {
  try {
    const record = recordOf(await submit(candidate))
    if (record?.ok === true) return record.idempotent === true ? 'duplicate' : 'added'
    await log({
      level: 'warn',
      message: 'candidate source: submit rejected',
      metadata: {
        source,
        reason: typeof record?.reason === 'string' ? record.reason : 'unknown',
        ...(typeof record?.detail === 'string' ? { detail: record.detail } : {})
      }
    })
    return 'failed'
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: submit failed',
      metadata: { source, message: error instanceof Error ? error.message : String(error) }
    })
    return 'failed'
  }
}

async function runItems<T>(
  items: readonly T[],
  map: (item: T) => Record<string, unknown> | undefined,
  skipMetadata: (item: T) => Record<string, unknown>,
  skipMessage: string,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  for (const item of items) {
    const candidate = map(item)
    if (candidate === undefined) {
      await log({ level: 'info', message: skipMessage, metadata: skipMetadata(item) })
      continue
    }
    counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
  }
}

async function syncNewHotTopics(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts,
  nowMs: number
): Promise<void> {
  const reader = port.readNewHotTopics
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  const since = new Date(nowMs - CANDIDATE_NEW_HOT_TOPIC_WINDOW_MS).toISOString()
  let feed: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readNewHotTopics']>>>
  try {
    feed = await reader({ since, limit: CANDIDATE_NEW_HOT_TOPIC_LIMIT })
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (feed.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: new hot topics unavailable',
      metadata: { reason: feed.reason ?? 'unknown' }
    })
    return
  }
  if (feed.state === 'empty') return
  await runItems(
    feed.items, newHotTopicCandidateOf, (item) => ({ slug: item.slug }),
    'candidate source: new hot topic incomplete, skipped', submit, log, counts
  )
}

async function syncWorthy(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  enrich: EnrichFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  let view: Awaited<ReturnType<PostCandidateSourceReadPort['readWorthyTopics']>>
  try {
    view = await port.readWorthyTopics()
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: worthy topics read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (view.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: worthy topics unavailable',
      metadata: { reason: view.reason ?? 'unknown' }
    })
    return
  }
  if (view.state === 'empty') return
  if (view.stale === true) {
    await log({
      level: 'info',
      message: 'candidate source: worthy topics stale, skipped',
      metadata: { capturedAt: view.capturedAt, items: view.items.length }
    })
    return
  }
  for (const item of view.items) {
    const candidate = worthyCandidateOf(item)
    if (candidate === undefined) {
      await log({ level: 'info', message: 'candidate source: worthy item incomplete, skipped', metadata: { slug: item.slug } })
      continue
    }
    const slug = item.slug.trim()
    const enrichedText = worthyEnrichedTextOf(item)
    const patch: CandidateEnrichInput = {
      idempotencyKey: `hot-topic:${slug}`,
      sourceRef: `square-hot-topic:${slug}`,
      ...(enrichedText === undefined ? {} : { text: enrichedText }),
      title: item.topicTag.trim(),
      sourceLabel: item.topicTag.trim(),
      requeueRejected: true
    }
    let result: CandidateEnrichResult | undefined
    try {
      result = await enrich(patch)
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: candidate enrich failed',
        metadata: { slug, message: error instanceof Error ? error.message : String(error) }
      })
      counts.failed += 1
      continue
    }
    if (result === undefined) {
      counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
      continue
    }
    if (result.ok) {
      counts[result.updated ? 'enriched' : 'duplicate'] += 1
      continue
    }
    if (result.reason === 'not-found') {
      counts[await submitOne(candidate, candidate.sourceRef as string, submit, log)] += 1
      continue
    }
    if (result.reason === 'not-enrichable') {
      await log({
        level: 'info',
        message: 'candidate source: candidate terminal, skipped',
        metadata: { slug, ...(result.currentStatus === undefined ? {} : { status: result.currentStatus }) }
      })
      counts.skipped += 1
      continue
    }
    await log({
      level: 'warn',
      message: 'candidate source: candidate enrich rejected',
      metadata: { slug, reason: result.reason, ...(result.detail === undefined ? {} : { detail: result.detail }) }
    })
    counts.failed += 1
  }
}

async function syncBlogger(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts
): Promise<void> {
  let cursor: string | undefined
  const seen = new Set<string>()
  for (;;) {
    let feed: Awaited<ReturnType<PostCandidateSourceReadPort['readBloggerPosts']>>
    try {
      feed = await port.readBloggerPosts(cursor === undefined ? undefined : { cursor })
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: blogger posts read failed',
        metadata: { message: error instanceof Error ? error.message : String(error) }
      })
      return
    }
    if (feed.state === 'unavailable') {
      await log({
        level: 'warn',
        message: 'candidate source: blogger posts unavailable',
        metadata: { reason: feed.reason ?? 'unknown' }
      })
      return
    }
    if (feed.state === 'empty') return
    await runItems(
      feed.items, bloggerCandidateOf, (post) => ({ postId: post.id, textState: post.textState }),
      'candidate source: blogger post unreadable or empty, skipped', submit, log, counts
    )
    const next = feed.nextCursor?.trim() ?? ''
    if (next === '' || seen.has(next)) return
    seen.add(next)
    cursor = next
  }
}

/**
 * 博主帖「信息价值」门槛（r55 §4.5）：候选表里 active 的 x-post 候选（pending_gate/gate_failed/pooled）
 * 按申猴价值状态读口撤下非 keep 的候选；价值后来判 keep 的已撤下候选恢复原候选（同 id/原 active 状态）；
 * picked/used/expired/非价值原因 discarded 不动。
 * `unavailable`/读口未接/抛错只记 warn 跳过本轮（不当成 all drop）；values 缺 key 的未知 ref 不误撤。
 */
async function syncBloggerValueGate(
  port: PostCandidateSourceReadPort,
  listActive: () => readonly ActiveBloggerCandidateRef[],
  listWithdrawn: () => readonly ActiveBloggerCandidateRef[],
  withdraw: (input: Readonly<{ sourceRefs: readonly string[]; reason: string }>) => readonly string[],
  restore: (input: Readonly<{ sourceRefs: readonly string[] }>) => readonly string[],
  log: JobLog['log']
): Promise<void> {
  let activeRefs: readonly string[]
  let withdrawnRefs: readonly string[]
  try {
    activeRefs = [...new Set(listActive()
      .map((entry) => entry.sourceRef)
      .filter((ref) => typeof ref === 'string' && ref.startsWith('x-post:') && ref.trim().length > 0))]
    withdrawnRefs = [...new Set(listWithdrawn()
      .map((entry) => entry.sourceRef)
      .filter((ref) => typeof ref === 'string' && ref.startsWith('x-post:') && ref.trim().length > 0))]
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: blogger value candidate list failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  const refs = [...new Set([...activeRefs, ...withdrawnRefs])]
  if (refs.length === 0) return
  const reader = port.readBloggerPostValueStates
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: blogger value states unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  let view: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readBloggerPostValueStates']>>>
  try {
    view = await reader(refs)
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: blogger value states read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (view.state === 'unavailable') {
    await log({
      level: 'warn',
      message: 'candidate source: blogger value states unavailable',
      metadata: { reason: view.reason }
    })
    return
  }
  const values = view.values
  if (values === null || typeof values !== 'object') {
    await log({
      level: 'warn',
      message: 'candidate source: blogger value states malformed',
      metadata: { reason: 'invalid-shape' }
    })
    return
  }
  const withdrawRefs = activeRefs.filter((ref) => {
    const value = values[ref]
    // active 候选里显式 drop/unjudged 先撤下（unjudged 暂不展示）；判 keep 后下面会恢复原候选。
    // values 缺 key（未知/缺失 ref）不误撤。
    return value === 'drop' || value === 'unjudged'
  })
  if (withdrawRefs.length > 0) {
    try {
      const withdrawn = withdraw({ sourceRefs: withdrawRefs, reason: BLOGGER_VALUE_DROP_REASON })
      if (withdrawn.length > 0) {
        await log({
          level: 'info',
          message: 'candidate source: blogger candidates withdrawn by value gate',
          metadata: { count: withdrawn.length, reason: BLOGGER_VALUE_DROP_REASON }
        })
      }
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: blogger candidates withdraw failed',
        metadata: { message: error instanceof Error ? error.message : String(error) }
      })
    }
  }
  // 价值判成 keep 的已撤下候选恢复原候选（同 id，不重新投递）；unjudged/drop 保持撤下。
  const restoreRefs = withdrawnRefs.filter((ref) => values[ref] === 'keep')
  if (restoreRefs.length === 0) return
  try {
    const restored = restore({ sourceRefs: restoreRefs })
    if (restored.length > 0) {
      await log({
        level: 'info',
        message: 'candidate source: blogger candidates restored by value keep',
        metadata: { count: restored.length, reason: 'blogger-value-keep' }
      })
      requestCandidateGate()
    }
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: blogger candidates restore failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
  }
}

async function syncNews(
  port: PostCandidateSourceReadPort,
  submit: SubmitFn,
  log: JobLog['log'],
  counts: Counts,
  nowMs: number
): Promise<void> {
  const reader = port.readNewsMaterials
  if (typeof reader !== 'function') {
    await log({
      level: 'warn',
      message: 'candidate source: news materials unavailable',
      metadata: { reason: 'not-wired' }
    })
    return
  }
  const since = new Date(nowMs - CANDIDATE_NEWS_WINDOW_MS).toISOString()
  let cursor: string | undefined
  const seen = new Set<string>()
  for (;;) {
    let view: Awaited<ReturnType<PostCandidateSourceReadPort['readNewsMaterials']>>
    try {
      view = await reader({ since, ...(cursor === undefined ? {} : { cursor }) })
    } catch (error) {
      await log({
        level: 'warn',
        message: 'candidate source: news materials read failed',
        metadata: { message: error instanceof Error ? error.message : String(error) }
      })
      return
    }
    if (view.state === 'unavailable') {
      await log({
        level: 'warn',
        message: 'candidate source: news materials unavailable',
        metadata: { reason: view.reason ?? 'unknown' }
      })
      return
    }
    if (view.state === 'empty') return
    await runItems(
      view.items, newsCandidateOf, (item) => ({ itemId: item.itemId }),
      'candidate source: news material incomplete, skipped', submit, log, counts
    )
    const next = view.nextCursor?.trim() ?? ''
    if (next === '' || seen.has(next)) return
    seen.add(next)
    cursor = next
  }
}

/**
 * `we-media.candidate-source-sync`（interval 5 分钟）：
 * 读申猴新上榜热点、热点 worthy、白名单博主帖（游标翻完）、24h 已判读新闻素材（游标翻完），
 * 逐条走现有 `submitCandidate` 唯一写口（经工具 handler）。
 * - 新上榜热点：readNewHotTopics 默认近 24h、上限 50；抓取即入池（不等 worthy/解读），text 为事实行；
 * - 热点 worthy：available 非 stale，pool=material、contentKind=link；幂等 hot-topic:<slug>（终身一次）；
 *   已有候选按窄写口补写解读/发帖理由，无账本行仍按原 submit 入池；
 * - 博主帖：available（信息价值门槛由申猴 feed 先过滤，keep 才供给），pool 暂保持 view；游标翻页取全；
 *   同步前按申猴价值状态读口撤下 active x-post 候选里 drop/unjudged 的（picked/used/expired/discarded 不动）；
 * - 新闻素材：readNewsMaterials 未落地/unavailable 记 warn 不写；since=now-24h，游标翻页取全；
 * - 单条失败只记日志不阻断；入池由现有 gate 请求路径入队初读（新入池才入队，重复不重复入队）。
 */
export async function runCandidateSourceSyncJob(context: JobLog, deps: CandidateSourceSyncDeps = {}): Promise<void> {
  const port = deps.port ?? currentPostCandidateSourceReadPort()
  if (port === undefined) {
    await context.log({ level: 'warn', message: 'candidate source: port not wired' })
    return
  }
  const submit: SubmitFn = deps.submit ?? ((candidate) => handleSubmitPostCandidate(candidate))
  const enrich: EnrichFn = deps.enrich ?? ((input) => currentCandidateToolPort()?.enrichCandidate(input))
  const listActiveBloggerCandidates: () => readonly ActiveBloggerCandidateRef[] = deps.listActiveBloggerCandidates
    ?? (() => currentCandidateToolPort()?.listActiveBloggerCandidateRefs() ?? [])
  const withdrawBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[]; reason: string }>) => readonly string[] =
    deps.withdrawBloggerCandidates
    ?? ((input) => currentCandidateToolPort()?.withdrawBloggerCandidates(input) ?? [])
  const listValueWithdrawnBloggerCandidates: () => readonly ActiveBloggerCandidateRef[] =
    deps.listValueWithdrawnBloggerCandidates
    ?? (() => currentCandidateToolPort()?.listValueWithdrawnBloggerCandidateRefs() ?? [])
  const restoreBloggerCandidates: (input: Readonly<{ sourceRefs: readonly string[] }>) => readonly string[] =
    deps.restoreBloggerCandidates
    ?? ((input) => currentCandidateToolPort()?.restoreBloggerCandidates(input) ?? [])
  const counts: Counts = { added: 0, duplicate: 0, enriched: 0, skipped: 0, failed: 0 }
  const nowMs = (deps.now ?? Date.now)()
  await syncNewHotTopics(port, submit, context.log, counts, nowMs)
  await syncWorthy(port, submit, enrich, context.log, counts)
  await syncBloggerValueGate(port, listActiveBloggerCandidates, listValueWithdrawnBloggerCandidates, withdrawBloggerCandidates, restoreBloggerCandidates, context.log)
  await syncBlogger(port, submit, context.log, counts)
  await syncBloggerGrowthAlerts(port, context.log, { nowMs, ...(deps.wake === undefined ? {} : { wake: deps.wake }) })
  await syncNews(port, submit, context.log, counts, nowMs)
  if (counts.added + counts.duplicate + counts.enriched + counts.skipped + counts.failed > 0) {
    await context.log({
      level: 'info',
      message: 'candidate source: sync run finished',
      metadata: { ...counts }
    })
  }
}

export async function handleCandidateSourceSyncJob(_payload: unknown, context: JobContext): Promise<void> {
  await runCandidateSourceSyncJob(context)
}
