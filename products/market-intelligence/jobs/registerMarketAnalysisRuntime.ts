import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
import { randomUUID } from 'node:crypto'
import type { JobContext, JobRuntime } from '@platform/jobs'
import type {
  NotificationSubmitOutcome,
  NotificationSubmitRequest
} from '@platform/notifications/contracts/notificationContracts'

/** 诊断标记的格式化仍从这里导出：既有调用方与用例不用改 import。 */
import { crossAssetAnalysisRanges } from '@capabilities/market-watch/browser'
import { regimeVerificationObservationOf } from '@capabilities/market-watch'
import { buildMarketAnalysisVerificationObservations, readFundingHistory } from '@capabilities/market-watch'
import type { IntelligencePipeline } from '@capabilities/data-sources'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import { createCapitalWorkRecordStore, createCapitalWorkWriter } from '@capabilities/funds-ledger'
import { createAnalysisSignificanceGate, formatCalendarReadDiagnostic } from '../analysis-runtime/analysisSignificanceGate'
import { createAnalysisSlotTick, marketOpenSessionSlotsJobDefinition, type SessionSlotInstant } from '@capabilities/market-open'
import { isRegisteredTriggerKey, isSignalTriggerKey, phaseForSignalTriggerKey, resolveTriggerKey, type AnalysisTriggerSource } from '../analysis-runtime/analysisTriggerSourcePolicy'
import { queryMacroRoute } from '@capabilities/macro-research'
import { createAnalysisRunService } from '../analysis-runtime/analysisLines'
import { configureEventGroupPolicy, createConfiguredEventGroupService } from '@platform/ai/analysis-run/run/eventGroupService'
import { createAnalysisChangeResolverForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { createEvidenceSnapshotService } from '@platform/ai/analysis-run/freeze/snapshotService'
import { hashAnalysisJson } from '@platform/ai/analysis-run/freeze/hash'
import { createMarketAnalysisRepository, type MarketAnalysisRepository } from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import type { AnalysisRuntimeDeps } from '../analysis-runtime/analysisRuntimeDeps'
import { createAnalysisRuntime, createProductAnalysisHookRegistry } from '../analysis-runtime/analysisRuntime'
import { createAnalysisConclusionManualSend, createAnalysisConclusionNotifier, type AnalysisConclusionSend } from '@capabilities/briefing'
import { sourceAgentIdOfRun } from '../analysis-runtime/marketRuntimeLine'
import { analysisFailureNoticeBindings, createAnalysisNoticeDeps, createMarketCalendarAnalysisDueTable, calendarReleaseAnalysisScanDefinition, registerCalendarReleaseAnalysisScanFromRuntime, createCalendarReleaseAnalysisEnqueue, calendarReleaseRunOutcome } from '@capabilities/event-watch'
import { listLatestSignalLedgerStates } from '@platform/ai/analysis-run/store/signalLedger'
import { createMarketAnalysisSqlite } from '@platform/ai/analysis-run/store/sqlite'
import { latestNewsSentimentForFreeze, newsSentimentForAttempt, moduleSignalEvidenceAdapter } from '@capabilities/intelligence'
import { prepareMarketAnalysisSnapshot } from '../analysis-runtime/analysisSnapshotPreparation'
import { createRuntimeNewsItemReader } from '@capabilities/intelligence'
import { createNewsInterpretationGroupEnsurer, createNewsInterpretationEndpoints, ensureBodyOf, toNewsLanguage, itemIdOfEscalationDedupeKey, createRuntimeSignalScanRunner, type NewsBodyEnrichment, type SignalsQueuedNotice } from '@capabilities/intelligence'
import { newsInterpretationPreparationPorts } from './newsInterpretationPreparationWiring'
import { createAnalysisRunEnqueuerForProduct } from '@platform/ai/analysis-run/run/analysisRunEnqueue'
import { buildEvidenceFingerprint } from '@platform/ai/analysis-run/freeze/hash'
import type { NewsInterpretationReadResult, NewsInterpretationRequestResult } from '../contracts/marketAnalysisIpcContracts'
import { readCanonicalAsOf, readSignificanceSignals, readString } from '@platform/ai/analysis-run'
import { createSessionSlotChecks } from '@capabilities/market-open'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { isMarketAnalysisEnabled, type MarketAnalysisSettings, type MarketAnalysisSettingsPatch } from '@platform/settings/store/marketAnalysisSettings'
import { MARKET_ANALYSIS_CONTRACT_POLICY, MARKET_ANALYSIS_ERROR_CODES, signalTriggerKey } from '@capabilities/briefing/browser'
import type { AnalysisDomain, AnalysisKind, EventGroupType, MarketAnalysisDataAccessProfileId, ModuleSignalModuleId } from '@capabilities/briefing/browser'
import { createMarketAnalysisSettingsService, type MarketAnalysisSettingsService } from '@platform/settings/store/marketAnalysisSettingsService'
import { createInMemoryMarketAnalysisSettingsStorage, createMarketAnalysisSettingsStore } from '@platform/settings/store/marketAnalysisSettingsStore'
import { createPredictionVerificationService } from '@capabilities/market-watch'
import type { PredictionVerificationObservation } from '@capabilities/market-watch'
import { parseCrossAssetSnapshot, type CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { registerAnalysisRunJobs } from '@platform/ai/analysis-run/run/registerAnalysisRunJobs'
import { configureAnalysisCapabilityRuntimes } from './analysisCapabilityRuntimeWiring'
import { isManualTriggerKey, notifyAnalysisFailure, shouldReportAutomaticFailure } from '@platform/ai/analysis-run/run/failureNotice'
import { isSignalLedgerError, resolveItemDomain, signalLedgerErrorCodes } from '@capabilities/shared-contracts'
import { acceptsNewsTriggerPointer, itemIdOfStoryKey, queuedSignalEvidence, type SignalWithWindow } from '@capabilities/intelligence'
import { analysisLedgerRowForRun } from '@platform/ai/analysis-run/run/analysisLedgerLink'
import { createAnalysisRunHousekeeping, initialMarketAnalysisRequestPolicy } from '@platform/ai/analysis-run'
import { join } from 'node:path'
import { createNewsDeepReviewRecorder, createNewsDeepReviewStoreOrUndefined, createNewsReadingHistoryLookup, createNewsMaterialStoreOrUndefined, readNewsMaterialsOf, createMaterialFirstMagnitudeOf, createNewsArrivalNotifier, createNewsMaterialWriter } from '@capabilities/intelligence'
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { MARKET_OPEN_SESSION_SLOTS_JOB } from '@capabilities/market-open'
const { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, run: RUN_MARKET_ANALYSIS_JOB } = analysisRunJobIds('market-intelligence')
const ANALYSIS_SESSION_SLOTS_JOB = MARKET_OPEN_SESSION_SLOTS_JOB
import { createGroupCorrectionRequestForProduct, createInitialAnalysisRequestForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { marketAnalysisInitialRequestIdentity } from '../catalogs/analysisRunRequestIdentity'
import { DAILY_MACRO_ANALYSIS_JOB, startScheduledDailyMacro } from '@capabilities/macro-research'
import { createSignalAnalysisRequestForProduct } from '@platform/desktop/main/analysisRunCapabilityWiring'
import { marketAnalysisSignalWiring } from '../catalogs/analysisSignalPolicy'
import type { SignalAnalysisService as PlatformSignalAnalysisService } from '@platform/ai/analysis-run/run/signalAnalysisRequest'
export { buildMarketAnalysisVerificationObservations } from '@capabilities/market-watch'
configureEventGroupPolicy(marketAnalysisSignalWiring.eventGroupPolicy)
export type MarketAnalysisRuntime = Readonly<{
  repository: MarketAnalysisRepository
  /**
   * 分析库的这条连接（`market-analysis.sqlite`）。
   *
   * 交出去是为了**只有一条连接**：日历发布分析的待跑表就住这个库里，写入口（日历线）与扫描方
   * （本文件）必须用同一个句柄。各开一条会各建一张同名空表——写进去的行永远扫不到，而两边都
   * 不报错。所以写入口只接收注入，不自己开库。
   */
  database: import('node:sqlite').DatabaseSync
  startRecovery: () => Promise<void>
  getSettings: () => Promise<MarketAnalysisSettings>
  updateSettings: (patch: MarketAnalysisSettingsPatch) => Promise<MarketAnalysisSettings>
  requestInitialAnalysis: ReturnType<typeof createInitialAnalysisRequestForProduct>
  /** 读者「重新生成」的按组入口：组里没有条目（模块信号、定时盘口建的组）也能重跑一次。 */
  requestGroupCorrection: (eventGroupId: string, triggerKey?: string, moduleId?: string) => Promise<{ eventGroupId: string; queued: true }>
  /** 最后一跳：规则线把一条模块信号交给它（见 `requestSignalAnalysis`）。 */
  requestSignalAnalysis: PlatformSignalAnalysisService<SignalWithWindow, EventGroupType>
  /** 抽屉里那枚「发送到频道」：按运行 id 取结论，走与自动推送同一条提交路。 */
  sendConclusion: AnalysisConclusionSend
  /** 只读：这条新闻有没有已有解读、是哪份证据的（R37 §9.2）。 */
  readNewsInterpretation: (itemId: string) => Promise<NewsInterpretationReadResult>
  /** 写：按这条新闻发起一次解读（R37 §1.1）；与旧手动入口共用入队核心，IPC 语义独立。 */
  requestNewsInterpretation: (itemId: string) => Promise<NewsInterpretationRequestResult>
  setCrossAssetQuery: (query: ((input: { range: '1h' | '24h' | '7d'; asOf: string }) => unknown) | undefined) => void
  /** Mounted by the bootstrap: the session ports are injected there, not built here. */
  dispose: () => void
}>

export function registerMarketAnalysisRuntime(input: Readonly<{
  newsBodyEnrichment?: NewsBodyEnrichment // 手动解读正文缺失时现场取正文；没装配＝老行为
  // 冻结前联网取证（A 方案）：平台搜索口的透传；没装配就不查。
  webEvidence?: Readonly<{ lookup: import('@platform/ai/analysis-run/evidence/webEvidence').WebEvidenceLookup; now: () => string; timeoutMs?: number }>
  jobRuntime: JobRuntime
  pipeline: IntelligencePipeline
  publicQueryService: MarketIntelligencePublicQueryService
  structuredModelInvocation: Pick<import('@platform/ai/invocation/structuredModelInvocation').StructuredModelInvocationService, 'invoke'>
  /** 启动窗口网络就绪门：只在启动引导装配时注入，缺席（headless/测试）不等待；不覆盖网络抖动。 */
  networkReadiness?: Readonly<{ wait: () => Promise<'ready' | 'not-ready'> }>
  /** Absent in headless wiring and most tests: behaves as a fresh install with no settings (documented default). */
  settingsService?: MarketAnalysisSettingsService
  /** 读者当前语言；分析正文按它在提交时决定用哪种语言书写。 */
  getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>
  /** 重点舆情读取器；缺省时该域记 `news-sentiment-unavailable`，不把「没有舆情」当「没有新闻」。 */
  newsSentimentQuery?: import('@capabilities/intelligence').AnalysisNewsSentimentQuery
  /** 舆情库保留期句柄（当前库）：能力读口晚绑定 retention target，供 data-sources 每日清理取用。 */
  newsStore?: () => Pick<import('@capabilities/intelligence').NewsSentimentStore, 'purgeBefore'> | undefined
  /** 触发判定用的单条情绪判定读取器（见 `analysisItemSeverity`）；缺省时严重度停在 medium，不冒充重要。 */
  latestNewsSentiment?: (itemId: string, asOf: string) => import('@capabilities/intelligence').NewsSentimentRecord | undefined
  /** 按**归并键**取这条新闻的最新判定（模块闸与卡片共用同一个取法）。 */
  latestNewsSentimentByStoryKey?: (storyKey: string, asOf: string) => import('@capabilities/intelligence').NewsSentimentRecord | undefined
  /** 按条目取待升级行（升级规则要判时新与冷启动；那条链没有判定行可读）。 */
  escalationByItemId?: (itemId: string) => import('@capabilities/intelligence').NewsSentimentEscalationRow | undefined
  /** 本地只做翻译后，申猴第一问评分/事实要读原文：按 itemId 取正文文本；缺省只给标题与摘录。 */
  newsBodyOf?: (itemId: string) => string | undefined
  /** 判读推送门槛读口（评分侧 GDELT 三字段，装配根包 store）；缺省＝不知道→不推并留诊断。 */
  newsPushMagnitudeOf?: import('../analysis-runtime/analysisLines').AnalysisLinePersistDeps['newsPushMagnitudeOf']
  /** 殿行要的「这条新闻判成什么」读口（评分库，装配处注入）；读不到给 undefined，殿行只缺「结果」那半句。 */
  newsJudgementOf?: (itemId: string) => import('@capabilities/intelligence').NewsWorkLogJudgement | undefined
  /** 殿详情量级三字段读口（评分库 scoring_json）；缺省＝不知道，整块缺席、不回落 strength。 */
  magnitudeOf?: (itemId: string) => import('@capabilities/intelligence').NewsMagnitude | undefined
  /** 自动分析冷启动基线；缺省时新闻闸把每条判「还没启用」并各记一行 skipped，可见可查。 */
  newsAnalysisBaseline?: Readonly<{ read: () => string | undefined; init: (now: string) => string }>
  dataDir: string
  now?: () => string
  /**
   * 读者时区（主进程唯一提供者）。缺省 UTC：headless 与绝大多数测试没有读者可问，
   * 固定值比「回落到运行机器的时区」诚实得多。
   */
  timeZone?: () => string
  /** 通知端口（额度提醒等）；缺省表示未装配运行时，分析与结算照常。日历发布不走这里，见下。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  crossAssetQuery?: (input: { range: '1h' | '24h' | '7d'; asOf: string }) => unknown
  /** 殿写入：装配层传进来的写入口（写失败只记日志，不影响结论）。 */
  recordDragonHall?: AnalysisRuntimeDeps['recordDragonHall']
  /** 一批信号入队之后的回调（2026-12-10）：待升级表靠它把行标成已处理；缺省＝没人要，扫描照常。 */
  onSignalsQueued?: (notice: SignalsQueuedNotice) => void
}>): MarketAnalysisRuntime {
  const now = input.now ?? (() => new Date().toISOString())
  const timeZone = input.timeZone ?? (() => 'UTC')
  // 没有 settingsService 的老行为不变（启用、跟随平台默认模型）；产品侧总是传文件版服务。
  const settingsService = input.settingsService ?? createMarketAnalysisSettingsService({
    store: createMarketAnalysisSettingsStore(
      createInMemoryMarketAnalysisSettingsStorage({ enabled: true, updatedAt: now() }),
      now
    ),
    now
  })
  const analysisSqlite = createMarketAnalysisSqlite(`${input.dataDir}/market-analysis.sqlite`)
  // 素材表（用户 2026-12-13）：判读侧写的行与深评取素材共用这一份；打不开＝不写不转，不拖垮分析。
  const newsMaterials = createNewsMaterialStoreOrUndefined(join(input.dataDir, 'intelligence-news-material.sqlite'))
  const magnitudeOf = createMaterialFirstMagnitudeOf(newsMaterials, input.magnitudeOf)
  // 殿行「已转深评」读口（Chief 2026-12-12）：选题包库只在这里开一次；打不开＝不知道，不拖垮分析运行时。
  const newsDeepReview = createNewsDeepReviewStoreOrUndefined(join(input.dataDir, 'news-deep-review.sqlite'))
  // 殿行判定读口在评分库；缺省＝不写内容（不报错、不写空话）。
  const repository = createMarketAnalysisRepository({
    storage: analysisSqlite, readerTimeZoneOf: timeZone, // 殿行「迟到补跑」与时间轴同判据（Chief 2026-12-15）
    ...(input.newsJudgementOf === undefined ? {} : { newsJudgementOf: input.newsJudgementOf })
  })
  repository.workLogRead.setDetailReaders?.({ ...(input.newsJudgementOf === undefined ? {} : { newsJudgementOf: input.newsJudgementOf }), magnitudeOf, ...(newsMaterials === undefined ? {} : { materialsOf: (itemId: string) => readNewsMaterialsOf(newsMaterials, itemId) }), isDeepReviewTransferred: (runId: string) => newsDeepReview?.isTransferred(runId) === true })
  /**
   * 资金面工作记录（用户 2026-12-09）：与殿同一个库，一行一次工作。
   * 写失败只留日志——台账不改分析结果（`createCapitalWorkWriter` 内部已包 try）。
   */
  const capitalWorkRecords = createCapitalWorkRecordStore(analysisSqlite.database)
  const writeCapitalWorkRecord = createCapitalWorkWriter({
    append: (record) => capitalWorkRecords.append(record),
    log: (line) => { console.log(JSON.stringify(line)) },
    previousRunOf: (day) => day === null ? null : (capitalWorkRecords.listByStablecoinDay(day).at(-1)?.runId ?? null)
  })
  const groups = createConfiguredEventGroupService<AnalysisDomain, EventGroupType>({ now, idFactory: () => `mi-eg-${randomUUID()}` })
  // 按 itemId 读持久化完整条目：手动按条解读与冻结都只认它（内存 Map 只是缓存）。
  const readNewsItem = createRuntimeNewsItemReader({ ...input, now })

  // 一条情报 → 一次变化：解析在平台装配 `analysisRunCapabilityWiring`（体积门禁）。
  const resolveChange = createAnalysisChangeResolverForProduct({
    pipeline: input.pipeline,
    ...(input.latestNewsSentiment ? { latestNewsSentiment: input.latestNewsSentiment } : {}),
    readItem: readNewsItem,
    now, resolveItemDomain, newsItemDomain: 'sentiment', groupTypeOf: domain => domain as EventGroupType
  })
  const snapshots = createEvidenceSnapshotService<AnalysisDomain, MarketAnalysisDataAccessProfileId, 'cryptoMarketAnalysisTriggerPolicy.v1', 'intelligence-item'>({ now, idFactory: () => `mi-es-${randomUUID()}`, schemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.schemaVersion, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' })
  configureAnalysisCapabilityRuntimes({ now, idFactory: () => `mi-es-${randomUUID()}`, publicQueryService: input.publicQueryService, pipeline: input.pipeline, repository, readItem: readNewsItem, ...(input.newsStore === undefined ? {} : { newsStore: input.newsStore }), ...(input.newsSentimentQuery === undefined ? {} : { newsSentimentQuery: input.newsSentimentQuery }), ...(input.latestNewsSentiment === undefined ? {} : { latestNewsSentiment: input.latestNewsSentiment }), ...(input.latestNewsSentimentByStoryKey === undefined ? {} : { latestNewsSentimentByStoryKey: input.latestNewsSentimentByStoryKey }), newsJudgementOf: input.newsJudgementOf, ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence }) })
  const runs = createAnalysisRunService({ repository, now, idFactory: () => `mi-ar-${randomUUID()}` })
  // 深评选题包（Chief 2026-12-12）：判读落库后，申猴判「转深评」就把素材打成包交给巳蛇线。
  const recordNewsDeepReview = createNewsDeepReviewRecorder({
    filePath: join(input.dataDir, 'news-deep-review.sqlite'),
    timeZone: timeZone(),
    ...(newsMaterials === undefined ? {} : { materialsOf: (itemId: string) => readNewsMaterialsOf(newsMaterials, itemId) })
  })
  const analysisRuntime = createAnalysisRuntime({
    ...(input.recordDragonHall === undefined ? {} : { recordDragonHall: input.recordDragonHall }),
    recordNewsDeepReview,
    ...(newsMaterials === undefined ? {} : { recordNewsMaterials: createNewsMaterialWriter(newsMaterials) }),
    /**
     * 到达提醒（2026-12-19 行为修复）：素材写成功后由新闻线调用；读口只从素材表取量级，
     * 不回落到旧评分字段。素材库没打开时整条 dep 不注入——没有素材就没有「这条有多大」。
     */
    ...(newsMaterials === undefined ? {} : {
      notifyNewsArrivalFromMaterials: createNewsArrivalNotifier({
        newsMaterials: () => newsMaterials,
        submit: input.submitNotification
      })
    }),
    repository,
    // 原文存档：每次模型调用一行，提示词在调用前落盘、回答在回来后回填。存储那半在
    // `repository.analysisIo`，这里只是把它交给编排器，不另开一条写路径。
    ...(repository.analysisIo ? { analysisIo: repository.analysisIo } : {}),
    // 身份锚点与闸门同一读法（架构师 2026-12-02 阻断 1）：按 storyKey 取最新判定，用它那条的 itemId。
    ...(input.latestNewsSentimentByStoryKey
      ? { latestNewsSentimentByStoryKey: input.latestNewsSentimentByStoryKey }
      : {}),
    ...(input.newsBodyOf === undefined ? {} : { newsBodyOf: input.newsBodyOf }),
    timeZone,
    readingHistory: createNewsReadingHistoryLookup({ dataDir: input.dataDir }), ...(input.latestNewsSentiment === undefined ? {} : { newsEventKindOf: (itemId: string) => { try { return input.latestNewsSentiment!(itemId, now())?.eventKind } catch { return undefined } } }), // 上一期读口（运行时建一次、只读懒打开）与时效线要的事件类
    structuredModelInvocation: input.structuredModelInvocation,
    // 盘口档走五问（用户 17:3x）；其它档不受影响。
    sessionDialogue: true,
    ...(repository.recordRunAuthor === undefined
      ? {}
      : { recordRunAuthor: (runId: string, botId: string) => repository.recordRunAuthor!(runId, botId) }),
    onCapitalWorkCompleted: writeCapitalWorkRecord,
    now,
    idFactory: () => randomUUID(),
    ...(input.getAppLanguage ? { getLanguage: async () => toNewsLanguage(await input.getAppLanguage!()) } : {}),
    ...createAnalysisNoticeDeps({ ...input, now, timeZone, createConclusionNotifier: createAnalysisConclusionNotifier }),  // newsPushMagnitudeOf 随 input 一起转手
    ...(input.networkReadiness ? { networkReadiness: input.networkReadiness } : {}),
  }, { hookRegistry: createProductAnalysisHookRegistry() })
  const predictionVerification = createPredictionVerificationService({
    repository,
    now,
    idFactory: () => `mi-pv-${randomUUID()}`
  })
  const significanceGate = createAnalysisSignificanceGate({
    now,
    // 连续读不到的计数落在当天窗口里（UTC 日 + 侧），跨重启不清零。
    readCalendarReadStreak: (utcDay) => repository.readCalendarReadStreak(utcDay),
    writeCalendarReadStreak: (input) => repository.writeCalendarReadStreak(input),
    queryMacroRoute: ({ asOf, months }) => queryMacroRoute(input.publicQueryService, { asOf, months }),
    // 返回行 id：盘口/日历的行是闸门自己写的，冻结之后要把它链到运行上，原因码才反查得到。
    recordDecision: (decision) => runs.recordDecision(decision),
    updateDecision: (rowId, decision, reasonCode) => repository.updateTriggerLedgerDecision(rowId, decision, reasonCode),
    // P3：当日额度被拒时告诉读者一次；按 UTC 日的键由平台声明展开，同一天重复被拒不会多一条。
    /**
     * 模块闸的两份输入，只有舆情那一档会读（见 `analysisModuleGates`）。
     *
     * 组里挂着的那条新闻的最新判定：组是由归并键建的，`eventRefs` 里就是这一簇的条目 id。
     *
     * 返回三种值，**不许合并**：
     * - 记录：查到了；
     * - `'missing'`：装配正常、账本行在，但库里没有这条判定——闸门记一行可见的
     *   `sentiment-no-judgment` 并跳过，不让冻结作业失败（2026-11-29 两次白扣额度的事故）；
     * - `undefined`：装配错（没注入读取器、没有账本行）——闸门炸，那是**对的**：默认摆到
     *   「不够强」会静默地少分析一条强新闻。
     */
    newsSentimentForAttempt: (attemptLedgerId, at) => newsSentimentForAttempt({
      attemptLedgerId, at, getRow: id => repository.getTriggerLedgerRow(id),
      byStoryKey: input.latestNewsSentimentByStoryKey,
      byItemId: input.latestNewsSentiment
    }),
    escalationForAttempt: (attemptLedgerId) => {
      if (input.escalationByItemId === undefined) return undefined
      const row = repository.getTriggerLedgerRow(attemptLedgerId)
      if (row === undefined) return undefined
      const itemId = itemIdOfEscalationDedupeKey(row.changeHash)
      return itemId === undefined ? undefined : input.escalationByItemId(itemId)
    },
    // 冷启动基线：没装配（生产者那一笔还没落）就没有基线，新闻闸把每一条判成「还没启用」
    // 并各记一行 skipped——可见、可查，而不是悄悄花掉事件线额度。
    ...(input.newsAnalysisBaseline === undefined ? {} : { newsAnalysisEnabledAt: () => input.newsAnalysisBaseline?.read() })
  })
  let crossAssetQuery = input.crossAssetQuery
  let disposed = false

  /**
   * An open counts as served only by a run that was requested *for that open* and succeeded inside
   * its delivery window.
   *
   * Deliberately not "a succeeded run in the window" — that rule silently collapsed two opens into
   * one: the previous day's 16:00 open was caught up at 01:21, its run finished at 01:22, and because
   * that instant sits inside the 00:00 open's window the 00:00 open was counted as served and never
   * analysed. The reader noticed before the code did ("那美洲盘的呢？").
   *
   * Not "a queued ledger row exists" either: the gate writes that row before the model call, so a
   * row alone would mark a failed attempt as delivered. A manual or data-driven analysis near an open
   * does not cancel the open for the same reason — the open's own analysis is what says what the
   * session looked like.
   */
  const slotChecks = createSessionSlotChecks({
    now,
    listRuns: () => repository.listRuns(),
    listEventGroups: () => repository.listEventGroups(),
    listTriggerLedger: eventGroupId => repository.listTriggerLedger(eventGroupId)
  })
  // tick 的日志行只有作业在跑时才写得出，所以别指望事后补记。
  let jobLog: ((input: { level: 'info' | 'warn'; message: string; metadata?: Record<string, unknown> }) => Promise<void>) | undefined
  const slotTick = createAnalysisSlotTick({
    now,
    timeZone,
    isDelivered: slotChecks.isDelivered,
    isAbandoned: slotChecks.isAbandoned,
    attemptsToday: slotChecks.attemptsToday,
    // Goes through the ordinary request path, so the gate's budget, interval and ledger apply.
    // 盘口到点就跑，**不以「先挑到一条合格情报」为前提**（用户 2026-11-29 定）。
    // 挑不到情报时退回「最近一次已发布结论那一组」按当前数据重出一份，触发键仍是这一场的
    // `schedule.<slot>.open`——触发来源、导读、账本都照它认。
    requestSlotAnalysis: instant => requestInitialAnalysis(undefined, undefined, 'refresh', 'session-slot', { slot: instant.slot })
      .then(() => undefined)
      .catch(async (error: unknown) => {
        if (!String((error as Error)?.message ?? error).includes('analysis-not-eligible')) throw error
        const newest = repository.listTimeline({ limit: 1 }).items[0]
        if (!newest) throw error
        await requestGroupCorrection(newest.eventGroupId, resolveTriggerKey('session-slot', 'refresh', instant.slot))
      }),
    log: (message, metadata) => jobLog?.({ level: 'info', message, metadata }) ?? Promise.resolve()
  })
  const analysisJobs = registerAnalysisRunJobs(input.jobRuntime, {
    runDailyMacro: () => startScheduledDailyMacro({ repository, requestGroupCorrection: () => requestGroupCorrection, now }),
    runSessionSlots: async (context) => {
      // The schedule is unarmed while the capability is off, and the handler still refuses: a run
      // queued before the switch was turned off must not spend a request either.
      if (!await isEnabled()) return
      jobLog = async input => { await context.log(input) }
      let result: Awaited<ReturnType<typeof slotTick.run>>
      try {
        result = await slotTick.run()
      } finally {
        // Keep the logger until the signal phase is done; only then clear it (switch re-checked after).
      }
      if (!await isEnabled()) { jobLog = undefined; return }
      await context.log({
        level: result.outcome === 'no-anchor' ? 'warn' : 'info',
        // The opens are named: "which session was this conclusion for" is the question the reader
        // and the timeline attribution both ask.
        message: `Market analysis session slots: ${result.outcome}`,
        metadata: { outcome: result.outcome, requested: result.requested, deferred: result.deferred }
      })
      try {
        await runSignalScan()
      } finally {
        jobLog = undefined
      }
    },
    freezeSnapshot: async (payload, context) => {
      if (!await isEnabled()) return
      return freezeSnapshot(payload, context)
    },
    runAnalysis: async (payload, context) => runAnalysis(payload, context),
    // The job run id only exists once the enqueue answers, so this is the write-back point rather
    // than the run handler: a queued analysis that never starts must still be reachable from the
    // run log, which is where a reader looks when a run did not happen.
    linkAnalysisRunToJob: (analysisRunId, jobRunId) => {
      repository.linkRunJobRun({ id: analysisRunId, jobRunId })
    },
    verifyPredictions: async (payload, context) => {
      if (!await isEnabled()) return
      const asOf = readCanonicalAsOf(payload)
      if (!asOf) throw new Error('analysis-invalid-job-payload')
      const readWireSnapshot = (query: { range: '1h' | '24h' | '7d'; asOf: string }): CrossAssetSnapshot | undefined => { try { return crossAssetQuery ? parseCrossAssetSnapshot(crossAssetQuery(query)) : undefined } catch { return undefined } }
      const result = predictionVerification.verifyDue({
        asOf,
        observations: buildMarketAnalysisVerificationObservations(asOf, input.pipeline.listItems(), {
          funding: await readFundingHistory(input.publicQueryService, asOf),
          crossAsset: crossAssetQuery ? { query: readWireSnapshot } : undefined,
          regime: regimeVerificationObservationOf(readWireSnapshot({ range: '24h', asOf }), asOf)
        })
      })
      // 结算本身不发通知：N8 calibration.result 已撤回，结算结果由校准视图呈现。
      await context.log({
        level: 'info',
        message: `Verified ${result.verified} due market prediction(s); skipped ${result.skipped}.`,
        metadata: { asOf, verified: result.verified, skipped: result.skipped }
      })
    },
    // `isEnabled` 定义在这个对象之后：这里只传取值函数，调用时才读它。
    // 冻结作业失败时立即把这批信号的账本行从 queued 翻走：作业默认只跑一次，这一次失败就是终态。
    abandonSignalAttempt: ({ attemptLedgerId, reasonCode }) => {
      repository.updateTriggerLedgerDecision(attemptLedgerId, 'skipped', reasonCode)
    },
    ...createAnalysisRunHousekeeping({
      isEnabled: () => isEnabled(), runs, jobRuntime: input.jobRuntime,
      jobIds: { freezeSnapshot: FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, run: RUN_MARKET_ANALYSIS_JOB },
      // 「已排队」的行不许无声挂着：作业终态失败而账本还是 queued 的，由同一条钟收拾（见 sweep）。
      ledger: {
        get: (id) => repository.getTriggerLedgerRow(id),
        skip: (id, reasonCode) => repository.updateTriggerLedgerDecision(id, 'skipped', reasonCode)
      },
      // 恢复补排的运行也要带着读者选的模型入队（冷启动竞态的根因就在这里）。
    })
  }, { productId: 'market-intelligence', definitionIdPrefix: 'market-analysis:', sessionSlotsDefinition: marketOpenSessionSlotsJobDefinition('market-intelligence'), dailyMacroJobId: DAILY_MACRO_ANALYSIS_JOB, calendarReleaseAnalysisDefinition: calendarReleaseAnalysisScanDefinition(),
    isRegisteredTriggerKey, ownsAttemptRow: isSignalTriggerKey }, { startRecovery: false })

  /**
   * The capability is armed from the stored switch, and only from it.
   *
   * Reading it may fail (a locked file, a store that is not ready yet); the failure is treated as
   * "off" so a broken settings read cannot silently re-arm automatic model calls.
   */
  const isEnabled = async (): Promise<boolean> => {
    try {
      return isMarketAnalysisEnabled(await settingsService.getSettings())
    } catch {
      return false
    }
  }
  const syncAnalysisSchedules = async (): Promise<void> => {
    analysisJobs.applySchedules(await isEnabled())
  }
  void syncAnalysisSchedules().catch(() => undefined)

  const startRecovery = async (): Promise<void> => {
    await input.jobRuntime.enqueueStartup('market-intelligence.recoverMarketAnalysisRuns').then(() => undefined).catch(() => undefined)
    // The staleness floor's 6-hour startup catch-up used to live here. The session slot tick owns
    // that job now: it runs on its own startup instance, and it decides what is owed from the opens
    // rather than from "the newest conclusion is old", which is what makes it able to catch up a
    // specific missed open instead of producing an unattributed refresh.
  }

  // 只读判读与写端点共用一套预计算与一份单飞账本（R37 §9），遗留手动刷新也读它：一条新闻只允许一份解读。
  const newsInterpretation = createNewsInterpretationEndpoints({
    ...newsInterpretationPreparationPorts({
      publicQueryService: input.publicQueryService, pipeline: input.pipeline, repository, readItem: readNewsItem,
      ...(input.newsSentimentQuery ? { newsSentimentQuery: input.newsSentimentQuery } : {}),
      ...(input.latestNewsSentiment ? { latestNewsSentiment: input.latestNewsSentiment } : {}), timeZone, now
    }), isEnabled,
    ensureGroup: createNewsInterpretationGroupEnsurer({ repository, groups, resolveChange }),
    ...(ensureBodyOf(input.newsBodyEnrichment) === undefined ? {} : { ensureBody: ensureBodyOf(input.newsBodyEnrichment)! }), // 正文缺失时先现场取一次

    enqueue: createAnalysisRunEnqueuerForProduct({ jobRuntime: input.jobRuntime, repository, now, productId: 'market-intelligence', definitionIdPrefix: 'market-analysis:manual-freeze:', titleOf: phase => phase.analysisPhase === 'correction' ? 'Refresh market analysis snapshot' : 'Freeze first market analysis snapshot' })
  })

  const requestInitialAnalysis = createInitialAnalysisRequestForProduct({ repository, jobRuntime: input.jobRuntime, listItems: () => input.pipeline.listItems(), now, isEnabled: isEnabled,
      createGroup: async itemId => {
        const resolved = await resolveChange({ changeId: itemId })
        // 读者点「立即分析」：认不出域与找不到条目都给同一句口径（「这条内容不满足分析条件」），
        // 但拒绝那条在日志里带着理由码，能查得到是哪种。
        if (resolved.state !== 'change') throw new Error('analysis-not-eligible')
        const group = groups.create(resolved.change)
        repository.appendEventGroup(group)
        return group
      }
    }, { identity: marketAnalysisInitialRequestIdentity, resolveTriggerKey })

  /**
   * 读者点「重新生成」的按组入口：模块信号与定时盘口建的组 `eventRefs` 为空，条目入口必然挑不到条目，
   * 所以「用现在的数据再出一份」只能按组走。与条目入口共用同一张失败码表与同一道开关/模型门。
   */
  const requestGroupCorrection = createGroupCorrectionRequestForProduct({ repository, jobRuntime: input.jobRuntime, now, isEnabled,
    }, marketAnalysisInitialRequestIdentity)

  // 最后一跳的接收端：规则线把一条信号交给它，它建组、写账本行、入 freeze。额度在闸门里判，
  // 这里只保证入口认得 `signal.*`（事件线）并把尝试行的 id 带进载荷。
  const requestSignalAnalysis = createSignalAnalysisRequestForProduct<SignalWithWindow, EventGroupType>({
    repository: repository as never,
    jobRuntime: input.jobRuntime,
    now,
    idFactory: () => randomUUID(),
    isEnabled
  }, { ...marketAnalysisSignalWiring, triggerKeyOf: signal => signalTriggerKey(signal.moduleId as ModuleSignalModuleId, signal.ruleId), queuedEvidenceOf: queuedSignalEvidence, itemIdOfStoryKey, phaseOf: phaseForSignalTriggerKey,
    isShapeMismatchLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.shapeMismatch),
    isRewriteRefusedLedgerError: error => isSignalLedgerError(error, signalLedgerErrorCodes.rewriteRefused) })
  // 日历发布分析的到点扫描：表、入队、回问都收在 `macro-calendar` 那边（装配文件只许变短）。
  registerCalendarReleaseAnalysisScanFromRuntime({
    jobRuntime: input.jobRuntime,
    database: analysisSqlite.database,
    requestAnalysis: requestSignalAnalysis,
    now,
    readRunOutcome: ({ dedupeKey }) => calendarReleaseRunOutcome({
      dedupeKey,
      listLatest: (keys) => listLatestSignalLedgerStates(analysisSqlite, keys, moduleSignalEvidenceAdapter),
      getRun: (id) => repository.getRun(id)
    })
  })
  // 扫描器与通知相位的装配在 `@capabilities/intelligence`（装配文件只许变短）。
  const runSignalScan = createRuntimeSignalScanRunner({
    now,
    querySignals: query => input.publicQueryService.queryModuleSignals(query),
    requestAnalysis: request => requestSignalAnalysis(request),
    log: async input => { await jobLog?.(input) },
    database: analysisSqlite.database,
    getCrossAssetQuery: () => crossAssetQuery,
    ...(input.submitNotification === undefined ? {} : { submitNotification: input.submitNotification }),
    ...(input.onSignalsQueued === undefined ? {} : { onSignalsQueued: input.onSignalsQueued })
  })

  return {
    repository,
    database: analysisSqlite.database,
    startRecovery,
    // 「发送到频道」：与自动推送同一个构造器、同一个提交入口，只换去重分量与收窄。
    sendConclusion: createAnalysisConclusionManualSend({
      repository,
      now,
      sourceAgentIdOfRun: (run) => sourceAgentIdOfRun({ ...run, moduleId: run.moduleId as never }),
      ...(input.submitNotification === undefined ? {} : { submit: input.submitNotification })
    }),
    getSettings: settingsService.getSettings,
    updateSettings: async (patch) => {
      const before = await settingsService.getSettings()
      const saved = await settingsService.updateSettings(patch)
      // Arming and storage stay one step: a stored "off" that left a schedule running would be a
      // lie the reader cannot see until the next automatic run.
      await syncAnalysisSchedules()
      // Turning it on also picks up whatever the previous session left queued, which is the one
      // moment that work exists and no schedule has run yet.
      if (!isMarketAnalysisEnabled(before) && isMarketAnalysisEnabled(saved)) await startRecovery()
      return saved
    },
    readNewsInterpretation: newsInterpretation.readNewsInterpretation,
    requestNewsInterpretation: newsInterpretation.requestNewsInterpretation,
    requestInitialAnalysis,
    requestGroupCorrection,
    requestSignalAnalysis,
    setCrossAssetQuery(query) {
      crossAssetQuery = query
    },
    dispose() {
      if (disposed) return
      disposed = true
      crossAssetQuery = undefined
      // 连接归这里所有（`repository` 用 `storage` 形态构造，它的 `close()` 是空操作）。
      analysisSqlite.close()
    }
  }


  /**
   * 冻结：先过意义闸门，再建上下文/快照，最后入队一次运行。
   *
   * 三段各写一条阶段日志（进作业的 `logs_json`）：主进程 console 不落文件，没有它就无法回答
   * 「这次冻结卡在哪一步」——2026-12-01 那次跑了三分半、日志却只有 `[]`，正是因为一条都没有。
   */
  async function freezeSnapshot(payload: unknown, jobContext?: Readonly<{ log: (entry: { level: 'info' | 'warn' | 'error'; message: string; metadata?: Record<string, unknown> }) => Promise<void> }>): Promise<Record<string, unknown> | void> {
    const stage = async (name: string, extra?: Record<string, unknown>): Promise<void> => {
      if (!jobContext) return
      await jobContext.log({ level: 'info', message: 'Market analysis freeze stage', metadata: { stage: name, ...extra } })
    }
    const value = payload as { eventGroupId: string; triggerKey: string; analysisPhase: 'initial' | 'review' | 'correction'; asOf: string; attemptLedgerId?: string; triggeredItemId?: string; analysisKind?: AnalysisKind; moduleId?: ModuleSignalModuleId; triggeredEventKey?: string; retryOfRunId?: string; attempt?: number }
    // R39 闸（判据在 `acceptsNewsTriggerPointer` 一处）：只有手动按条解读与重点舆情模块信号可带 itemId。
    if (!acceptsNewsTriggerPointer(value)) return { eventGroupId: value.eventGroupId }
    const previousSnapshot = repository.listSnapshots(value.eventGroupId).at(-1)
    // Decided before anything is built: a skipped evaluation must not leave a snapshot or a run.
    const gate = await significanceGate.evaluate({
      eventGroupId: value.eventGroupId, triggerKey: value.triggerKey, asOf: value.asOf, previousSnapshot,
      ...(value.attemptLedgerId ? { attemptLedgerId: value.attemptLedgerId } : {})
    })
    // 读不到的状态在这里落一行；`not-wired` 也要落，否则接线被改坏和「本来没接」分不开。
    if (gate.route && (gate.route.official.state === 'unavailable' || gate.route.provider.state === 'unavailable')) {
      console.log(formatCalendarReadDiagnostic(gate.route))
    }
    await stage('gate', { decision: gate.decision, triggeredEvents: gate.triggeredEventKeys.size })
    if (gate.decision === 'skipped') return { eventGroupId: value.eventGroupId }
    // 日历发布的通知**不在这里**：它跟着采集走（`macroEventLandedNotifier`）。挂在分析闸门上，
    // 读者就会在「日历已刷新、分析没跑/被跳过」时什么也收不到——一件事发生了，不该由另一个开关
    // 决定要不要说出来。
    const group = repository.getEventGroup(value.eventGroupId)
    if (!group) throw new Error('analysis-event-group-not-found')
    // Decided before the (up to twenty) per-item evidence reads: a refused first analysis must not
    // pay for the sentiment window it is not going to publish.
    const runHistory = repository.listRuns()
    if (value.analysisPhase === 'initial' && runHistory.some(run => run.eventGroupId === group.id && initialMarketAnalysisRequestPolicy.blockingStatuses.includes(run.status))) throw new Error('analysis-already-available')
    // 建上下文、追加锚点与舆情、补触发项、算指纹——与只读接口共用同一个函数（架构师裁定 §9.2）。
    const prepared = await prepareMarketAnalysisSnapshot({
      publicQueryService: input.publicQueryService, pipeline: input.pipeline, repository,
      readItem: readNewsItem, ...(input.webEvidence === undefined ? {} : { webEvidence: input.webEvidence }),
      ...(input.newsSentimentQuery ? { newsSentimentQuery: input.newsSentimentQuery } : {}),
      // 判定与模块闸同一条读法（架构师 2026-12-02 §2）；没挂 story 读口时回退 itemId 读口。
      ...latestNewsSentimentForFreeze({ attemptLedgerId: value.attemptLedgerId,
        getRow: id => repository.getTriggerLedgerRow(id), byStoryKey: input.latestNewsSentimentByStoryKey,
        fallback: input.latestNewsSentiment, now }),
      timeZone
    }, { eventGroupId: value.eventGroupId, asOf: value.asOf, triggeredEventKeys: gate.triggeredEventKeys,
      ...(value.triggeredItemId ? { triggeredItemId: value.triggeredItemId } : {}), triggerKey: value.triggerKey, moduleId: value.moduleId ?? null, ...(value.analysisKind === undefined ? {} : { analysisKind: value.analysisKind }) })
    if ('state' in prepared) throw new Error(prepared.errorCode)
    const snapshot = snapshots.freeze({
      eventGroupId: value.eventGroupId,
      context: prepared.context,
      ...(prepared.trigger ? { trigger: prepared.trigger } : {}),
      // The predecessor fixes the frozen "what changed" record for this snapshot.
      ...(previousSnapshot ? { previous: previousSnapshot } : {})
    })
    repository.appendSnapshot(snapshot)
    await stage('snapshot', { hasTrigger: prepared.trigger !== undefined })
    const result = runs.enqueue({
      // 冻结载荷是跨重启的：R39 之前排上的那次不带类别，而那时所有冻结都归市场线。
      // 现在每个入队点都显式给类别；这里的回退只兜升级瞬间还在队列里的旧载荷。
      analysisKind: value.analysisKind ?? 'market',
      // 只有信号触发的载荷带模块段；盘口、手动、日历、条目这四条路径不给，运行行写 null。
      moduleId: value.moduleId ?? null,
      // 只有日历发布路径带事件键（`releaseKey` 的第一段）；其余触发写 null。
      triggerEventKey: value.triggeredEventKey ?? null,
      eventGroupId: value.eventGroupId, snapshotId: snapshot.id, snapshotHash: snapshot.snapshotHash,
      analysisPhase: value.analysisPhase, triggerKey: value.triggerKey,
      // 重跑身份（用户 2026-12-09）：载荷带了就原样落到运行行；没带仍是首跑（null / 1）。
      retryOfRunId: value.retryOfRunId ?? null,
      attempt: value.attempt ?? 1,
      // Decided here, with the snapshot in hand: no change record / cut facts / degraded subject are
      // all knowable now, so nothing needs a later write-back.
      validationMode: resolveTriggerFocus(snapshot).mode
    })
    // The attempt row was written before this run existed; now that it does, fill it in. The sweep
    // that decides whether a queued row is still waiting or was never claimed reads this column, so
    // leaving it null would make a row that does have a run look abandoned.
    // 这个运行要能从账本反查回「为什么跑」。两条来源：信号尝试自己那行（id 随载荷进来），
    // 或闸门刚为盘口/日历写的那行（运行当时还不存在，所以现在补链接）。
    const ledgerRowToLink = analysisLedgerRowForRun({
      ...(value.attemptLedgerId === undefined ? {} : { attemptLedgerId: value.attemptLedgerId }),
      decisionRowId: gate.decisionRowId
    })
    if (ledgerRowToLink !== undefined) {
      repository.linkTriggerLedgerRun({ id: ledgerRowToLink, analysisRunId: result.run.id, snapshotHash: snapshot.snapshotHash })
    }
    await stage('run-enqueued', { analysisRunId: result.run.id })
    return {
      eventGroupId: value.eventGroupId, analysisRunId: result.run.id,
      // Carried to the run job so the prompt can say what triggered this analysis.
      ...(gate.signals.length > 0 ? { significanceSignals: JSON.stringify(gate.signals) } : {})
    }
  }




  async function runAnalysis(payload: unknown, context: JobContext): Promise<void> {
    const analysisRunId = readString(payload, 'analysisRunId')
    const run = analysisRunId ? repository.getRun(analysisRunId) : undefined
    if (!run) return
    // 这里原来还有一道 R39 闸：快照带触发指针且 `analysisKind !== 'news'` 就在调模型前退休这条运行。
    // 它在 2026-12-02 被删：当时信号触发的舆情运行写的是 `'market'`，这道闸拦掉了自己该跑的运行。
    // 2026-12-07 起那条运行本来就写 `'news'`（用户：自动也按新闻解读），闸的前提不再成立，
    // **不要加回来**——「不许读不到新闻还去写综述」由校验器守着（缺证据就拒收）。
    // The switch may have been turned off while this run sat in the queue. Ending it as cancelled
    // says what happened; calling the model anyway would spend the request the switch was there to
    // prevent.
    if (!await isEnabled()) {
      repository.updateRunStatus({ id: run.id, status: 'cancelled', completedAt: now(), failureCode: MARKET_ANALYSIS_ERROR_CODES.cancelled, failureDetailCode: MARKET_ANALYSIS_ERROR_CODES.notEnabled })
      await context.log({ level: 'info', message: 'Market analysis skipped: disabled', metadata: { analysisRunId: run.id } })
      return
    }
    const carried = readSignificanceSignals(payload)
    const result = await analysisRuntime.run({ analysisRunId: run.id, signal: context.signal, ...(carried.length > 0 ? { significanceSignals: carried } : {}) })
    await context.log({ level: result.status === 'succeeded' ? 'info' : 'error', message: 'Market analysis result', metadata: { analysisRunId: run.id, status: result.status, ...(result.errorCode ? { errorCode: result.errorCode } : {}) } })
    // 失败要有人回答（用户 2026-11-17）：手动每一次都发；自动只报链路级（连续 3 次或 2 小时零成功），
    // 30 分钟同码合并、次数由平台合并计数给。通知发不出去不影响运行记录。
    if (result.status === 'failed' || result.status === 'invalid-output') {
      const settled = repository.getRun(run.id) ?? run
      const failureCode = settled.failureCode ?? result.errorCode ?? null
      const history = repository.listRuns()
        .filter(candidate => candidate.eventGroupId === run.eventGroupId && candidate.id !== run.id && candidate.queuedAt <= settled.queuedAt)
        .sort((left, right) => right.queuedAt.localeCompare(left.queuedAt))
      const manual = isManualTriggerKey(settled.triggerKey)
      if (manual || shouldReportAutomaticFailure({ occurredAt: settled.completedAt ?? now(), history })) {
        await notifyAnalysisFailure(input.submitNotification, {
          kind: manual ? 'manual' : 'automatic', analysisKind: settled.analysisKind,
          runId: settled.id, eventGroupId: settled.eventGroupId, triggerKey: settled.triggerKey,
          failureCode, failureDetailCode: settled.failureDetailCode ?? null,
          occurredAt: settled.completedAt ?? now()
        }, analysisFailureNoticeBindings)
      }
    }
  }

}
