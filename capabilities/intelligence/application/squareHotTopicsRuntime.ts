import { join } from 'node:path'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'
import { createHotTopicsAgentTaskRunner } from './hotTopicsAgentTask'
import { createMonkeyDigestAgentTaskRunner } from './monkeyDigestAgent'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import type { SourceProfileStore } from '@capabilities/data-sources'

import { buildAnalysisTaskMessages } from '../analysis/analysisTaskMessage'
import { INTELLIGENCE_MONKEY_FETCH_AGENT_ID } from '../agents/roles'
import type { SquareHotTopicsBoardView } from '../contracts/squareHotTopicsBoard'
import { BLOGGER_FEED_MATERIAL_MAX_LIMIT, type BloggerFeedQuery, type BloggerFeedView } from '../contracts/bloggerPosts'
import type { MonkeyHandoffRecord, MonkeyHandoffWriteRecord } from '../contracts/monkeyHandoff'
import { judgeBloggerPostLeads } from '../analysis/monkeyLeadWiring'
import type { NewsSentimentSettings } from '../schema/newsSentiment'
import { createMonkeyLeadJudgmentStore, monkeyLeadJudgmentStorePolicy } from '../store/monkeyLeadJudgmentStore'
import {
  createSquareHotTopicsCollector,
  type PlatformPageRead,
  type SquareHotTopicsRunResult
} from '../square-hot-topics/squareHotTopicsCollector'
import {
  createMarketInfoDecisionNotifier,
  notifyDecidedNewTopicsAfterMarketInfo,
  type SquareHotTopicsMarketInfoDecision
} from '../square-hot-topics/hotTopicsNewArrivalNotice'
import { createSquareHotTopicsJob, SQUARE_HOT_TOPICS_SOURCE_ID } from '../square-hot-topics/squareHotTopicsJob'
import { bindNewHotTopicsReader } from '../square-hot-topics/newHotTopicsRead'
import {
  ensureHotTopicProofForBackfill,
  processPendingHotTopicProofs,
  seedNewTopicProofsOnCapture
} from '../square-hot-topics/squareHotTopicsProofRuntime'
import { createHotTopicProofFetchPage } from '../square-hot-topics/squareHotTopicsProof'
import { hotTopicProofOfRecord, type EnsureHotTopicProofInput } from '../contracts/hotTopicProof'
import { marketInfoOfState } from '../square-hot-topics/hotTopicMarketInfo'
import {
  processSquareHotTopicsBatch,
  type SquareHotTopicsAskPort
} from '../square-hot-topics/squareHotTopicsProcessing'
import { squareHotTopicsTaskPlan } from './squareHotTopicsTaskPlan'
import { hasPendingBloggerLead } from '../analysis/monkeyLeadWiring'
import {
  runSquareHotTopicsDailySummary,
  runSquareHotTopicsPatrol
} from '../square-hot-topics/squareHotTopicsPatrolRun'
import {
  createSquareHotTopicsStore,
  squareHotTopicsStoragePolicy,
  type SquareHotTopicTopicState,
  type SquareHotTopicsLatest
} from '../square-hot-topics/squareHotTopicsStore'
import { setSquareHotTopicsReader } from '../square-hot-topics/squareHotTopicsTool'
import {
  buildHotTopicBoardResult,
  buildWorthyTopicsResult,
  setHotTopicBoardReader,
  setWorthyTopicsReader
} from '../square-hot-topics/squareHotTopicsWorthy'

/** 当前榜只读视图的数据来源（store 的两个读口；同一份 store，不开第二份库）。 */
export type SquareHotTopicsBoardSource = Readonly<{
  readLatest: (now: string) => SquareHotTopicsLatest | undefined
  listTopicStates: () => readonly SquareHotTopicTopicState[]
}>

/**
 * 把最近一次抓取与逐话题状态合成「当前榜」。`listTopicStates` 不带币种/涨跌，
 * 按 rank+topicUrl 从 capture 行合并；过期仍带 rows（页面照常显示旧榜并标过期）。
 * 从没抓到过才是 not-captured；读库异常照旧抛出，不冒充「没有」。
 */
export function buildSquareHotTopicsBoard(source: SquareHotTopicsBoardSource, now: string): SquareHotTopicsBoardView {
  const latest = source.readLatest(now)
  if (latest === undefined) return { state: 'not-captured' }
  const quotes = new Map(latest.capture.items.map(item => [`${item.rank}|${item.topicUrl}`, item]))
  // 页面/舞台用的可用热点全集：只含 marketInfo===true 的话题（未判与 false 都不返回），
  // 保留原榜 rank；全被过滤时仍是 ok/expired + 空 rows（不退成 not-captured）。
  const rows = source.listTopicStates()
    .filter((state) => marketInfoOfState(state) === true)
    .map((state) => {
    const quote = quotes.get(`${state.rank}|${state.topicUrl}`)
    return {
      rank: state.rank,
      topicTag: state.topicTag,
      topicUrl: state.topicUrl,
      ...(state.discussingCount === undefined ? {} : { discussingCount: state.discussingCount }),
      ...(quote?.coinSymbol === undefined ? {} : { coinSymbol: quote.coinSymbol }),
      ...(quote?.coinChange === undefined ? {} : { coinChange: quote.coinChange }),
      ...(state.importance === undefined ? {} : { importance: state.importance }),
      ...(state.eventKind === undefined ? {} : { eventKind: state.eventKind }),
      ...(state.interpretation === undefined ? {} : { interpretation: state.interpretation }),
      ...(state.postWorthy === undefined ? {} : { postWorthy: state.postWorthy })
    }
  })
  return {
    state: latest.stale ? 'expired' : 'ok',
    capturedAt: latest.capture.capturedAt,
    sourcePage: latest.capture.sourcePage,
    rows
  }
}

/**
 * 采集成功 → 新话题账本/手机推送（独立 try/catch，先于分类/解读/巡榜）。
 * 采集失败/空榜/0 条不调用 onCaptured；通知/账本异常只留日志，不影响采集结果与后续处理。
 */
export async function collectSquareHotTopicsAndNotify(
  collect: () => Promise<SquareHotTopicsRunResult>,
  onCaptured: (capturedAt: string) => Promise<unknown>,
  log?: (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) => void
): Promise<SquareHotTopicsRunResult> {
  const result = await collect()
  if (result.state === 'captured') {
    try {
      await onCaptured(result.capturedAt)
    } catch (error) {
      log?.('warn', 'Square hot topics new-arrival failed', {
        marker: 'mi.square-hot-topics.new-arrival', state: 'failed',
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
  return result
}

/**
 * 分类步骤 + 新话题推送：分类成功或抛错都先跑一次「market-info 结论后的推送」，
 * 保证解读/ worthy 失败不会吞掉已判出有市场信息的新话题推送。
 */
export async function runSquareHotTopicsClassificationWithNotice<T>(
  classify: () => Promise<T>,
  notifyNewTopics: () => Promise<void>
): Promise<T> {
  let result: T
  try {
    result = await classify()
  } catch (error) {
    await notifyNewTopics()
    throw error
  }
  await notifyNewTopics()
  return result
}

/**
 * 广场热点采集/判读的运行时块（从 intelligenceSelfRuntime 抽出，保持职责聚焦与文件体积）。
 * 行为与原内联实现一致：启动采集 job、读最新热点并暴露巡查投影。
 */
export function createIntelligenceSquareHotTopicsRuntime(input: Readonly<{
  dataDir: string
  jobRuntime: CapabilityRuntimePorts['jobRuntime']
  log?: CapabilityRuntimePorts['log']
  readPlatformPage?: CapabilityRuntimePorts['readPlatformPage']
  structuredModelInvocation: CapabilityRuntimePorts['structuredModelInvocation']
  profileStore: SourceProfileStore
  getNewsSentimentSettings: () => Promise<NewsSentimentSettings>
  getTimeZone: () => string
  /** 申猴 → 辰龙交接写入（lead 判定产出的唯一写口，由 self runtime 注入）。 */
  upsertMonkeyHandoff?: (input: MonkeyHandoffWriteRecord) => Promise<MonkeyHandoffRecord>
  /** 博主帖全量只读口（7 天窗）；lead 判定只读它，不改变它对巳蛇的全量语义。 */
  readBloggerFeed?: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
  /** 平台通知提交口（与 newsArrival 同一注入路径）；未接时新话题只在账本里、不推手机。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  /** #85 证明用：平台搜索口（provider 就绪/搜索）与代理感知 fetch；缺省按未接处理。 */
  webSearch?: CapabilityRuntimePorts['webSearch']
  platformFetch?: CapabilityRuntimePorts['platformFetch']
}>) {
  const { dataDir, profileStore } = input
  const squareHotTopicsStore = createSquareHotTopicsStore(join(dataDir, squareHotTopicsStoragePolicy.fileName))
  const squareHotTopicsCollector = createSquareHotTopicsCollector({
    readPage: input.readPlatformPage as PlatformPageRead | undefined,
    now: () => new Date().toISOString(),
    publish: (capture) => squareHotTopicsStore.replaceCapture(capture)
  })
  const logLine = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>): void => {
    input.log?.(level, message, fields)
  }
  const proofFetchPage = input.platformFetch === undefined
    ? undefined
    : createHotTopicProofFetchPage(input.platformFetch)
  /**
   * 采集成功后先 seed 内部证明 pending（不立即写新话题账本、不推手机）。
   * 独立 try/catch：seed 失败不拖垮采集；证明/推送在分类出 market-info 结论后触发。
   */
  const collectWithNewArrivalNotice = (): Promise<SquareHotTopicsRunResult> =>
    collectSquareHotTopicsAndNotify(
      () => squareHotTopicsCollector.collect(),
      async (capturedAt) => {
        seedNewTopicProofsOnCapture({ store: squareHotTopicsStore, capturedAt })
      },
      logLine
    )
  /** 分类写出 market-info 结论后：跑证明轮，再只把 proven+eligible 且未试过的新话题发一批。 */
  const notifyNewTopicsAfterMarketInfo = async (): Promise<void> => {
    try {
      squareHotTopicsStore.applyNewTopicsMarketInfo(
        squareHotTopicsStore.listTopicStates().map((state) => ({
          slug: state.slug,
          marketInfo: marketInfoOfState(state)
        }))
      )
      await processPendingHotTopicProofs({
        store: squareHotTopicsStore,
        now: () => new Date().toISOString(),
        ...(input.webSearch?.searchWeb === undefined ? {} : { searchWeb: input.webSearch.searchWeb }),
        ...(input.webSearch?.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: input.webSearch.isWebSearchProviderReady }),
        ...(proofFetchPage === undefined ? {} : { fetchPage: proofFetchPage }),
        log: logLine
      })
      const nowIso = new Date().toISOString()
      const latest = squareHotTopicsStore.readLatest(nowIso)
      await notifyDecidedNewTopicsAfterMarketInfo({
        store: squareHotTopicsStore,
        capturedAt: latest?.capture.capturedAt ?? nowIso,
        ...(input.submitNotification === undefined ? {} : { submit: input.submitNotification }),
        log: logLine
      })
    } catch (error) {
      logLine('warn', 'Square hot topics new-arrival notice failed', {
        marker: 'mi.square-hot-topics.new-arrival', state: 'failed',
        reason: error instanceof Error ? error.message : String(error)
      })
    }
  }
  const hotTopicsInvocation = createAnalysisInvocation({
    // 2026-12-24 用户定：热点（盯榜、分类、解读）归青尾执行，不再走申猴会话。
    resolveRuntime: async () => resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_FETCH_AGENT_ID),
    timeoutMs: 90_000,
    buildTaskMessages: buildAnalysisTaskMessages
  })
  const laneLog = (event: string, fields: Readonly<Record<string, unknown>>) => {
    input.log?.('warn', event, fields)
  }
  // 青尾：一次任务（分类批次/巡榜/日报/热点 lead 轮）共用一段，任务之间各换一段；整段持 bot 车道。
  const hotAgentTasks = createHotTopicsAgentTaskRunner({
    agentId: INTELLIGENCE_MONKEY_FETCH_AGENT_ID,
    runPrefix: 'square-hot-topics',
    invocation: hotTopicsInvocation,
    squadTaskKind: 'hot-topics',
    laneLog
  })
  const askAgent: SquareHotTopicsAskPort = hotAgentTasks.ask
  const runHotTask = hotAgentTasks.run
  // 博主帖 lead 判定归墨尾（2026-12-24 用户定）：与热点/新闻分开的调用身份。
  // 墨尾的 invocation + 任务边界与信息价值闸门共用同一份构造（r55 §十二）。
  const digestAgentTasks = createMonkeyDigestAgentTaskRunner({
    runPrefix: 'monkey-blogger-lead',
    squadTaskKind: 'blogger-lead',
    laneLog
  })
  const askDigest: SquareHotTopicsAskPort = digestAgentTasks.ask
  const runDigestTask = digestAgentTasks.run
  // lead 判定的「判过即留痕」库（含否），避免同一话题/帖子每轮重复问模型。
  const leadJudgmentStore = (() => {
    try {
      return createMonkeyLeadJudgmentStore(join(dataDir, monkeyLeadJudgmentStorePolicy.fileName))
    } catch (error) {
      input.log?.('warn', 'Monkey lead judgment store unavailable', {
        reason: error instanceof Error ? error.message.slice(0, 120) : 'Error'
      })
      return undefined
    }
  })()
  const squareHotTopicsJob = createSquareHotTopicsJob({
    jobRuntime: input.jobRuntime,
    collect: collectWithNewArrivalNotice,
    process: async () => {
      const log = (level: 'info' | 'warn', message: string, fields: Readonly<Record<string, unknown>>) =>
        input.log?.(level, message, fields)
      // 两阶段分类：market-info 一问判完立即写账本并推手机，不等其余分类问/解读/ worthy/lead。
      const marketInfoNotifier = createMarketInfoDecisionNotifier({
        store: squareHotTopicsStore,
        ...(input.submitNotification === undefined ? {} : { submit: input.submitNotification }),
        notify: false,
        log
      })
      let proofAndPushDone = false
      const onMarketInfoDecided = async (decisions: readonly SquareHotTopicsMarketInfoDecision[]): Promise<void> => {
        await marketInfoNotifier(decisions)
        // #88 顺序：market-info → 写 market_info/proof → 证明轮+推送 → 合并分类/解读；证明/推送失败不阻断阶段二。
        await notifyNewTopicsAfterMarketInfo()
        proofAndPushDone = true
      }
      const notifyAfterClassify = async (): Promise<void> => {
        if (proofAndPushDone) return
        await notifyNewTopicsAfterMarketInfo()
        proofAndPushDone = true
      }
      const initialPlan = squareHotTopicsTaskPlan({
        states: squareHotTopicsStore.listTopicStates(),
        previousTopicUrls: squareHotTopicsStore.previousTopicUrls(),
        now: new Date().toISOString(),
        timeZone: input.getTimeZone(),
        hasDailySummary: (slotKey) => squareHotTopicsStore.hasDailySummary(slotKey)
      })
      let processed: Awaited<ReturnType<typeof processSquareHotTopicsBatch>> = {
        pending: 0, classified: 0, failed: 0, partial: 0, interpreted: 0
      }
      if (initialPlan.needsClassify) {
        processed = await runSquareHotTopicsClassificationWithNotice(
          () => runHotTask('classify', () => processSquareHotTopicsBatch({
            store: squareHotTopicsStore,
            askAgent,
            now: () => new Date().toISOString(),
            log,
            proofOf: (slug) => squareHotTopicsStore.proofs.getProof(slug),
            onMarketInfoDecided
          })),
          notifyAfterClassify
        )
      } else {
        // #4：无待分类/补问不进 classify 任务；代码侧 #85 证明轮+推送（重试/补推）照常跑一次。
        await notifyNewTopicsAfterMarketInfo()
        proofAndPushDone = true
      }
      const statesAfterClassify = squareHotTopicsStore.listTopicStates()
      const patrolPlan = squareHotTopicsTaskPlan({
        states: statesAfterClassify,
        previousTopicUrls: squareHotTopicsStore.previousTopicUrls(),
        now: new Date().toISOString(),
        timeZone: input.getTimeZone(),
        hasDailySummary: (slotKey) => squareHotTopicsStore.hasDailySummary(slotKey)
      })
      const patrolInput = {
        store: squareHotTopicsStore,
        askAgent,
        now: () => new Date().toISOString(),
        log,
        ...(processed.localFailure === undefined ? {} : { localModelFailure: processed.localFailure })
      }
      if (patrolPlan.needsPatrol) {
        await runHotTask('patrol', () => runSquareHotTopicsPatrol(patrolInput))
      } else {
        // 无变化/无 worthy：不进 bot 任务，但保留既有 no-change 轮次记录（函数内部不调 askAgent）。
        await runSquareHotTopicsPatrol(patrolInput)
      }
      const summaryPlan = squareHotTopicsTaskPlan({
        states: squareHotTopicsStore.listTopicStates(),
        previousTopicUrls: squareHotTopicsStore.previousTopicUrls(),
        now: new Date().toISOString(),
        timeZone: input.getTimeZone(),
        hasDailySummary: (slotKey) => squareHotTopicsStore.hasDailySummary(slotKey)
      })
      if (summaryPlan.needsSummary) {
        await runHotTask('summary', () => runSquareHotTopicsDailySummary({
          store: squareHotTopicsStore,
          askAgent,
          now: () => new Date().toISOString(),
          timeZone: input.getTimeZone(),
          log
        }))
      }
      // 博主帖 lead 判定（2026-12-24 晚补）：不拦在采集/分类失败里，单独 try。
      // 用户 2026-12-25 纠正：辰龙只收舆情（新闻）lead；热点 lead 判定已停（没有消费者，省模型调用）。
      // x-post lead 仍写内部 handoff 供每日摘要「博主观点」，但 queryMonkeyHandoffLeads 只返回 news lead。
      if (input.upsertMonkeyHandoff !== undefined && leadJudgmentStore !== undefined) {
        const upsertHandoff = input.upsertMonkeyHandoff
        try {
          if (input.readBloggerFeed !== undefined) {
            const feed = await input.readBloggerFeed({ window: '7d', limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT })
            if (hasPendingBloggerLead(feed, leadJudgmentStore)) {
              await runDigestTask('lead', () => judgeBloggerPostLeads({
                feed,
                ask: askDigest,
                store: leadJudgmentStore,
                upsertHandoff,
                now: () => new Date().toISOString(),
                log
              }))
            }
          }
        } catch (error) {
          log('warn', 'Monkey lead judging failed', {
            reason: error instanceof Error ? error.message.slice(0, 160) : 'Error'
          })
        }
      }
    },
    isEnabled: async () => (await profileStore.resolveProfile(SQUARE_HOT_TOPICS_SOURCE_ID))?.enabled === true,
    log: (entry) => input.log?.(entry.level, entry.message, entry.fields),
    catchUpDue: () => {
      const latest = squareHotTopicsStore.readLatest(new Date().toISOString())
      return latest === undefined || latest.stale
    }
  })
  squareHotTopicsJob.start()
  void (async () => {
    try { await squareHotTopicsJob.sync() } catch { /* sync 自己已经写过 detail 日志 */ }
    try { await squareHotTopicsJob.catchUp() } catch (error) {
      input.log?.('warn', 'Square hot topics catch-up failed', {
        marker: 'mi.square-hot-topics.capture',
        state: 'failed',
        reason: error instanceof Error ? error.name : 'Error'
      })
    }
  })()
  const proofOf = (slug: string) => hotTopicProofOfRecord(squareHotTopicsStore.proofs.getProof(slug))
  const proofEligibleOf = (slug: string) =>
    hotTopicProofOfRecord(squareHotTopicsStore.proofs.getProof(slug), { requireEligible: true }) !== undefined
  const worthySource = {
    readLatest: (now: string) => squareHotTopicsStore.readLatest(now),
    listTopicStates: () => squareHotTopicsStore.listTopicStates(),
    proofOf,
    proofEligibleOf
  }
  setSquareHotTopicsReader((now) => squareHotTopicsStore.readLatest(now))
  setWorthyTopicsReader((now) => buildWorthyTopicsResult(worthySource, now))
  setHotTopicBoardReader((now) => buildHotTopicBoardResult(squareHotTopicsStore, now))
  bindNewHotTopicsReader(squareHotTopicsStore, () => new Date().toISOString())
  const readPatrol = () => ({
    rounds: squareHotTopicsStore.listPatrolRounds().map((round) => {
      let change: { newTopics: string[]; dropped: string[]; surges: string[] } = { newTopics: [], dropped: [], surges: [] }
      try {
        const parsed = JSON.parse(round.changeJson) as Partial<typeof change>
        change = {
          newTopics: Array.isArray(parsed.newTopics) ? parsed.newTopics : [],
          dropped: Array.isArray(parsed.dropped) ? parsed.dropped : [],
          surges: Array.isArray(parsed.surges) ? parsed.surges : []
        }
      } catch { change = { newTopics: [], dropped: [], surges: [] } }
      return {
        at: round.at,
        change,
        agentCalled: round.agentCalled,
        ...(round.interpretation === undefined ? {} : { interpretation: round.interpretation }),
        postWorthySnapshot: round.postWorthySnapshot,
        ...(round.failureCode === undefined ? {} : { failureCode: round.failureCode })
      }
    }),
    dailySummaries: squareHotTopicsStore.listDailySummaries()
  })
  return {
    squareHotTopicsJob,
    /** lead 判定记录库（含否）：每日摘要取「窗口内判为可能影响价格交易」的博主帖时只读它。 */
    leadJudgmentStore,
    readPatrol,
    /** 申猴 worthy 话题现读（给发帖线候选来源读口）：同一份 store，只出已判 worthy 且解读完成的话题。 */
    readWorthyTopics: (now: string = new Date().toISOString()) => buildWorthyTopicsResult(worthySource, now),
    /** 当前榜有市场信息的话题 + 势能（marketInfo===true；false 与未判不返回；给候选上下文现场复核）：同一份 store，不带 interpretation 全文。 */
    readHotTopicBoard: (now: string = new Date().toISOString()) => buildHotTopicBoardResult(squareHotTopicsStore, now),
    /** 当前榜只读（申猴·情报黑市用）：同一份 store 现读，`now` 可注入供确定性测试。 */
    readBoard: (now: string = new Date().toISOString()): SquareHotTopicsBoardView =>
      buildSquareHotTopicsBoard(squareHotTopicsStore, now),
    /** #85 旧候选一次性补证口：拿到/复用同一 proof；不写账本/推送/读者 UI。 */
    ensureHotTopicProof: async (request: EnsureHotTopicProofInput) =>
      ensureHotTopicProofForBackfill({
        store: squareHotTopicsStore,
        request,
        now: () => new Date().toISOString(),
        ...(input.webSearch?.searchWeb === undefined ? {} : { searchWeb: input.webSearch.searchWeb }),
        ...(input.webSearch?.isWebSearchProviderReady === undefined ? {} : { isWebSearchProviderReady: input.webSearch.isWebSearchProviderReady }),
        ...(proofFetchPage === undefined ? {} : { fetchPage: proofFetchPage }),
        runId: 'old-candidate-backfill',
        log: logLine
      })
  }
}
