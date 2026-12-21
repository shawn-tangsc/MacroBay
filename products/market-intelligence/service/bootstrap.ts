import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import '../catalogs/agentHallPorts'
import type { JobRuntime } from '@platform/jobs'
import { getNotificationRuntime } from '@platform/notifications'
import type { EventBusRuntime } from '@platform/message-bus'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'
import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import type { ProductServiceDisposerRegistrar } from '@platform/product-registry/productServiceDisposerRegistry'
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
import { createPlatformWebSocketFactory } from '@platform/network/platformWebSocket'
import type { NetworkSettings } from '@platform/settings/schema/appSettings'
import { webSearchHooksOf } from '@platform/ai/web-search'
import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import { getIntelligenceModule, getIntelligenceProductDataDir } from './intelligence/intelligenceModule'
import { configureDataSourcesServicePorts } from '@capabilities/data-sources'
import { analysisManualEntryWiring, registerMarketAnalysisIpc } from './intelligence/ipc/marketAnalysisIpc'
import type { ProductAgentPlatformDeps } from '@platform/desktop/main/productAgentPlatformWiring'
import { mountSignalAnalysisReader } from '@platform/ai/analysis-run/run/mountSignalAnalysisReader'
import { registerIntelligenceAgentToolHandlers } from '../agent-capabilities/handlerRegistry'

import { OPTION_SKEW_COLLECT_JOB_ID, wireOptionSkew } from '@capabilities/sentiment'
import { marketWatchCrossAssetOps, marketWatchReadPorts, setMacroMarketSnapshotToolReader } from '@capabilities/market-watch'
import { eventWatchMacroCalendarOps, eventWatchOnSourceEnabledChanged, eventWatchReadPorts, eventWatchRefreshSourceToggles, eventWatchSyncCalendarSchedules } from '@capabilities/event-watch'
import { macroResearchReadPorts, macroResearchSyncPolicyPathSchedules, recordDragonHallWithConfiguredWriter } from '@capabilities/macro-research'
import { createBlsApiCompatibilityHost } from '@capabilities/event-watch/browser'
import type { BlsApiCompatibilityProbe } from '@capabilities/event-watch/browser'

const blsApiCompatibilityHost = createBlsApiCompatibilityHost()

/**
 * 产品启动依赖 = 宿主注入面 + 产品自己的会话端口 + **平台的智能体会话契约**。
 *
 * 第三项过去是这里自己抄的一份（字段相同、名字不同），两次因为两边漂移而红；
 * 现在形状只有一个出处：`ProductAgentPlatformDeps`。
 */
export type ProductBootstrapDependencies = ProductAgentPlatformDeps & {
  register: ProductIpcRegistrar
  jobRuntime: JobRuntime
  eventBusRuntime: EventBusRuntime
  getProviderState?: () => Promise<ProviderState>
  getAppLanguage?: () => Promise<'zh-CN' | 'en-US'>
  /** 模型服务页「默认模型」只读投影（翻译偏好跟随其中的默认翻译模型）。 */
  /** Reader zone: schedule and day boundary follow it. */ getTimeZone: () => string
  registerProductAgentToolHandler: (registration: ProductAgentToolHandlerRegistration) => void
  registerProductCache: ProductCacheRegistrar
  registerProductDisposer?: ProductServiceDisposerRegistrar
  secretVault?: SecretVault
  platformFetch?: typeof fetch
  /** 平台注入的「无头读页面」；产品不自己 new BrowserWindow（广场热门话题采集用）。 */ readPlatformPage?: import('@capabilities/intelligence').PlatformPageRead
  getNetworkSettings?: () => Promise<NetworkSettings>
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  onSettingsCommitted?: (listener: (change: Readonly<{ changedKeys: readonly string[]; next: Readonly<{ timeZone: string }> }>) => void) => () => void
  /**
   * 用隐藏窗口把一版简报画成图（自动推送带图）。入口 URL、preload、窗口纪律都在主进程那一侧，
   * 所以由组合根注入；未注入＝不出图，那条推送退回只发正文。
   */
  capturePoster?: (input: Readonly<{
    product: string
    entry: string
    params: Readonly<Record<string, string>>
    selector: string
  }>) => Promise<import('@platform/desktop/main/window/offscreenCaptureWindow').OffscreenCaptureOutcome>
}

export function getBlsApiCompatibilityProbe(): BlsApiCompatibilityProbe | undefined {
  return blsApiCompatibilityHost.getProbe()
}

export function registerServices(deps: ProductBootstrapDependencies): void {
  blsApiCompatibilityHost.initialize(Object.freeze({ platformFetch: deps.platformFetch }))
  const register: ProductIpcRegistrar = deps.register
  // A product-owned job arms its own schedule from the switch; the module only forwards the event.
  const sourceEnableListeners = new Map<string, () => void>()
  const platformFetch = deps.platformFetch ?? (() => { throw new Error('market-intelligence-platform-fetch-required') })
  // AI 轮次端口（§9.7.2 的 AgentTurnPort）随殿端口装配在 registerProductAgentHallPorts 注册。
  const intelligenceModule = getIntelligenceModule(deps.jobRuntime, {
    ...(deps.log ? { log: deps.log } : {}), ...(deps.readPlatformPage === undefined ? {} : { readPlatformPage: deps.readPlatformPage }),
    getProviderState: deps.getProviderState, getAppLanguage: deps.getAppLanguage,
    getTimeZone: deps.getTimeZone,
    eventBusRuntime: deps.eventBusRuntime,
    platformFetch,
    recordDragonHall: recordDragonHallWithConfiguredWriter,
    ...webSearchHooksOf(deps), // 平台联网三条口（就绪/检索/正文抓取）：deps 没给就不带键。
    // 通知运行时是平台单例，等用的时候再取：装配完成在注册产品服务之后。
    submitNotification: async (request) => getNotificationRuntime().submit(request),
    // 读者点「推送到手机」时走这条：平台只重投那一条已有记录，不新建、不改内容。
    redeliverPush: (input) => getNotificationRuntime().redeliverPush(input), clearAlarmByIdentity: (input) => getNotificationRuntime().clearAlarmByIdentity(input),
    // The gold price stream needs the proxy-aware platform socket, and the shell can only build that
    // once network settings are readable — so it is handed over as a thunk, never as a raw WebSocket.
    ...(deps.getNetworkSettings
      ? { createPlatformWebSocket: () => createPlatformWebSocketFactory({ getNetworkSettings: deps.getNetworkSettings! }) }
      : {}),
    ...(deps.onSettingsCommitted ? { onSettingsCommitted: deps.onSettingsCommitted } : {}), onCalendarEnabledChanged: () => { void eventWatchSyncCalendarSchedules() },
    // 读者一拨开关，产品自有作业就跟着排期/撤期（`sourceEnableListeners` 在下面装配时登记）。
    // 通用采集作业与宏观市场、DXY、Nasdaq 100 那几条不由这里管：它们的闸是服务里的同一处。
    onSourceEnabledChanged: (sourceId) => {
      sourceEnableListeners.get(sourceId)?.()
      eventWatchOnSourceEnabledChanged(sourceId)
      if (sourceId === 'policy-path-market') void macroResearchSyncPolicyPathSchedules()
    },
    ...(deps.capturePoster === undefined ? {} : { capturePoster: deps.capturePoster })
  })
  // A reader who changes their display zone means "08:05 is my 08:05 from now on", and they will not
  // also open the briefing setting to press save. The platform tells us after the new zone is in
  // effect, and the module moves its stored zone and re-registers the run.
  // 期权偏斜（合并卡右半）：采集归产品自有作业（一小时一轮），开关一拨就排期/撤期；
  // 探针同时接给「数据源 → Deribit 期权 → 测试连接」，失败如实报「需要代理」。
  const optionSkewWiring = wireOptionSkew({
    jobRuntime: deps.jobRuntime,
    platformFetch,
    productId: 'market-intelligence',
    jobId: OPTION_SKEW_COLLECT_JOB_ID,
    dataDir: getIntelligenceProductDataDir(),
    ...(eventWatchReadPorts.calendarBackend() === undefined ? {} : { database: eventWatchReadPorts.calendarBackend()!.database }),
    // 这一轮的「采到没采到 / 聚合几行 / 写进去几行」必须进主进程日志，否则又是「跑完了、什么也没说」。
    ...(deps.log === undefined ? {} : { log: deps.log }),
    isEnabled: async () => (await intelligenceModule.sourceProfileStore.resolveProfile('deribit-options')).enabled,
    // DVOL 与偏斜同一组采集、同一份存储：读口在这里一起接上，「未接」与「没有读数」才分得开。
    // 卡底那句的 BTC 日收盘也在这里接：日界归跨资产 `closeAtUtcDay`，`asOfMs` 每次查询由卡带进来，这里不固化时刻。
    onReady: (parts) => { intelligenceModule.publicQueryService.setOptionSkewReader(() => parts.readSnapshot()); intelligenceModule.publicQueryService.setDvolReader(parts.readDvol); intelligenceModule.publicQueryService.setBtcDayCloseReader(marketWatchReadPorts.readBtcDayClose); intelligenceModule.sourcesService.setOptionSkewProbe(() => parts.probe()) }
  })
  sourceEnableListeners.set('deribit-options', () => optionSkewWiring.sync({ collectNow: true }))
  deps.registerProductDisposer?.(async () => {
    // The gold stream closes first: it must not survive the module whose store it reports against.
    await intelligenceModule.macroMarketLive.dispose()
    intelligenceModule.marketAnalysisRuntime.dispose()
  })

  configureDataSourcesServicePorts({
    sourcesService: intelligenceModule.sourcesService,
    translationService: intelligenceModule.translationService,
    retryItemAssessment: (input) => getIntelligenceService(intelligenceModule).retryItemAssessment(input),
    crossAssetProfiles: intelligenceModule.crossAssetProfiles,
    sourceCredentials: intelligenceModule.sourceCredentials,
    requestGovernanceQueue: intelligenceModule.requestGovernanceQueue,
    onProfilesChanged: async () => {
      eventWatchRefreshSourceToggles()
      await eventWatchSyncCalendarSchedules()
      await macroResearchSyncPolicyPathSchedules()
    }
  })
  registerMarketAnalysisIpc(register, intelligenceModule.marketAnalysisRuntime.repository, {
    // The same two queries the analysis macro route reads, so an event's context matches it.
    queryMacroEconomicCalendarMonth: (input) => eventWatchReadPorts.queryMacroEconomicCalendarMonth(input as never),
    queryMarketCalendarMonth: (input) => eventWatchReadPorts.queryMarketCalendarMonth(input)
  }, {
    ...deps,
    requestInitialAnalysis: intelligenceModule.marketAnalysisRuntime.requestInitialAnalysis,
    ...analysisManualEntryWiring(intelligenceModule.marketAnalysisRuntime),
    getAnalysisSettings: intelligenceModule.marketAnalysisRuntime.getSettings,
    updateAnalysisSettings: intelligenceModule.marketAnalysisRuntime.updateSettings,
    sendConclusion: (input) => intelligenceModule.marketAnalysisRuntime.sendConclusion(input),
    queryModuleSignalRead: (input) => intelligenceModule.publicQueryService.queryModuleSignalRead(input)
  })
  // 「这条信号分析过没有」的读口：装配层这里挂一次，卡片才有状态可显示。漏挂不会报错，只会
  // 让每张卡都显示「这次没查到」，所以这一处有专门的用例断言它真的被调用。
  mountSignalAnalysisReader({
    addReader: reader => intelligenceModule.publicQueryService.addSignalAnalysisReader(reader),
    repository: intelligenceModule.marketAnalysisRuntime.repository,
    analysisOffByReader: async () => !(await intelligenceModule.marketAnalysisRuntime.getSettings()).enabled
  })
  // 产品旧查询面仍供旧分析读路径使用：值全部来自能力公开读口（能力自建运行时持有唯一数据源）。
  intelligenceModule.publicQueryService.setMacroEconomicCalendarQuery({
    queryMonth: (input: unknown) => eventWatchReadPorts.queryMacroEconomicCalendarMonth(input as never)
  } as never)
  intelligenceModule.publicQueryService.setMacroMarketSnapshotQuery({
    snapshot: () => macroResearchReadPorts.queryMacroMarketSnapshot() as never
  })
  intelligenceModule.publicQueryService.setMacroRatesSnapshotQuery({
    snapshot: () => macroResearchReadPorts.queryMacroRatesSnapshot() as never
  })
  intelligenceModule.publicQueryService.setMacroHistoryAsOfQuery({
    read: (input) => macroResearchReadPorts.queryMacroHistoryAsOf(input) as never
  })
  intelligenceModule.publicQueryService.setPolicyPathQuery({
    read: (input) => macroResearchReadPorts.queryPolicyPath(input)
  })
  intelligenceModule.setPolicyPathQuery({
    read: (input) => macroResearchReadPorts.policyPathQuery.read(input)
  })
  intelligenceModule.bindCalendarStandardWriteLayer(() => eventWatchReadPorts.calendarBackend()?.writeLayer as never)
  setMacroMarketSnapshotToolReader(() => marketWatchReadPorts.queryMacroMarketSnapshot())
  // Read-only startup diagnostic. The timeline renders the same empty state for "the
  // table is empty" and "the read failed", so the main process states the count it
  // can actually read. Counts only: no row contents and no credentials.
  try {
    const analysisRepository = intelligenceModule.marketAnalysisRuntime.repository
    console.log(JSON.stringify({
      marker: 'MI_ANALYSIS_READ_DIAGNOSTIC',
      timeline: analysisRepository.listTimeline({ limit: 50 }).items.length,
      groups: analysisRepository.listEventGroups().length,
      runs: analysisRepository.listRuns().length,
      newestTimelineAt: analysisRepository.listTimeline({ limit: 1 }).items[0]?.occurredAt ?? null
    }))
  } catch (error) {
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_READ_DIAGNOSTIC', state: 'failed', errorCode: error instanceof Error ? error.message : 'unknown' }))
  }
  // Start only now that the socket constructor is bound: a first reconcile before this would fail
  // once and then sit in backoff for a whole profile-check interval.
  void intelligenceModule.macroMarketLive.reconcile().catch(() => undefined)
  // The agent write surface reaches these two runtimes only through the facades below. The calendar
  // writes are the same functions `registerMacroEconomicCalendarIpc` calls (one factory, one result
  // boundary), and the three reads are what the audit records before/after and what the calendar
  // revision hashes. The cross-asset lease runtime stays the single implementation too.
  const crossAssetOps = marketWatchCrossAssetOps()
  registerIntelligenceAgentToolHandlers(deps.registerProductAgentToolHandler, {
    jobRuntime: deps.jobRuntime,
    intelligenceModule,
    getAppLanguage: deps.getAppLanguage,
    macroCalendarOps: eventWatchMacroCalendarOps(),
    crossAssetOps
  })
}
