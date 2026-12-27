import type { JobContext } from '@platform/jobs'
import type { wakeDshBotByName } from '@platform/ai/agent/capabilities/askBot'

import {
  currentPostCandidateSourceReadPort,
  type PostCandidateSourceReadPort
} from '../contracts/candidateSourcePort'
import type { ActiveBloggerCandidateRef } from '../store/candidateWithdraw'
import { BLOGGER_VALUE_DROP_REASON } from '../store/candidateWithdraw'
import {
  bloggerCandidateOf,
  newsCandidateOf
} from './candidateSourceMapping'
import { currentCandidateToolPort } from './candidateToolPorts'
import { requestCandidateGate } from './candidateJobPorts'
import { handleSubmitPostCandidate } from './toolHandlers'
import {
  submitOne,
  runItems,
  syncNewHotTopics,
  syncWorthy,
  type Counts,
  type EnrichFn,
  type JobLog,
  type SubmitFn
} from './candidateHotTopicSourceSync'
import {
  runHotTopicProofBackfill,
  currentHotTopicProofBackfillDataDir
} from './hotTopicProofBackfill'
import { syncBloggerGrowthAlerts } from './bloggerGrowthAlertSync'
export { CANDIDATE_NEW_HOT_TOPIC_LIMIT, CANDIDATE_NEW_HOT_TOPIC_WINDOW_MS } from './candidateHotTopicSourceSync'

/** 新闻素材只取最近 24 小时内发布且已判读落库的（产品定稿 §2.10.3；可调）。 */
export const CANDIDATE_NEWS_WINDOW_MS = 24 * 60 * 60 * 1_000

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
  /** #85 旧候选补证备份目录（默认由 wirePostBoard 绑定 dataDir）；用例可注入。 */
  backfillDataDir?: string
  /** §9.61.4 热点掉榜主动移出（默认经当前候选工具端口）。 */
  discardOffBoardHotTopics?: (input: Readonly<{ onBoardSlugs: readonly string[] }>) => readonly string[]
}>

async function syncHotTopicOffBoard(
  port: PostCandidateSourceReadPort,
  discard: (input: Readonly<{ onBoardSlugs: readonly string[] }>) => readonly string[],
  log: JobLog['log']
): Promise<void> {
  const reader = port.readHotTopicBoard
  if (typeof reader !== 'function') return
  let board: Awaited<ReturnType<NonNullable<PostCandidateSourceReadPort['readHotTopicBoard']>>>
  try {
    board = await reader()
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: hot topic board read failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
    return
  }
  if (board.state !== 'available' || board.stale === true) return
  const onBoardSlugs = board.items.map((item) => item.slug)
  try {
    const discarded = discard({ onBoardSlugs })
    if (discarded.length > 0) {
      await log({
        level: 'info',
        message: 'candidate source: hot topics off board discarded',
        metadata: { count: discarded.length, candidateIds: [...discarded] }
      })
    }
  } catch (error) {
    await log({
      level: 'warn',
      message: 'candidate source: hot topic off-board discard failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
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
 * 读申猴新上榜热点（读口只返回 proven+eligible）、热点 worthy、白名单博主帖（游标翻完）、24h 已判读新闻素材（游标翻完），
 * 逐条走现有 `submitCandidate` 唯一写口（经工具 handler）。
 * - 新上榜热点：readNewHotTopics 默认近 24h、上限 50；必须带 proof，text=事实行+来源/证据行、url=proof.sourceUrl；
 * - 热点 worthy：available 非 stale，pool=material、contentKind=link；幂等 hot-topic:<slug>（终身一次）；
 *   已有候选按窄写口补写解读/发帖理由并保留证明，无账本行仍按原 submit 入池；
 * - 旧未采用热点候选（pending_gate/pooled）一次性补证/撤下：备份+审计后同条补写或 discard；复用本 job，不新增定时器；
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
  try {
    await runHotTopicProofBackfill({
      port,
      log: context.log,
      now: () => nowMs,
      enrich,
      dataDir: deps.backfillDataDir ?? currentHotTopicProofBackfillDataDir()
    })
  } catch (error) {
    await context.log({
      level: 'warn',
      message: 'candidate source: hot topic proof backfill failed',
      metadata: { message: error instanceof Error ? error.message : String(error) }
    })
  }
  await syncWorthy(port, submit, enrich, context.log, counts)
  const discardOffBoardHotTopics = deps.discardOffBoardHotTopics
    ?? ((input) => currentCandidateToolPort()?.discardOffBoardHotTopicCandidates(input) ?? [])
  await syncHotTopicOffBoard(port, discardOffBoardHotTopics, context.log)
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
