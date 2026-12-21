import type { ProductIpcRegistrar } from '@platform/desktop/ipc/productIpcRegistry'
import type { JobRuntime } from '@platform/jobs'
import { getNotificationRuntime } from '@platform/notifications'
import type { EventBusRuntime } from '@platform/message-bus'
import type { ProviderState } from '@platform/ai/providers/modelProviderTypes'
import type { ProductCacheRegistrar } from '@platform/storage/cache-governance/productCacheRegistrar'
import type { ProductServiceDisposerRegistrar } from '@platform/product-registry/productServiceDisposerRegistry'
import type { SecretVault } from '@platform/secrets/secretVaultTypes'
import { createPlatformWebSocketFactory } from '@platform/network/platformWebSocket'
import type { NetworkSettings } from '@platform/settings/schema/appSettings'
import { webSearchHooksOf } from '@platform/ai/web-search'
import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import { getIntelligenceModule } from './intelligence/intelligenceModule'
import { configureDataSourcesServicePorts } from '@capabilities/data-sources'
import { analysisManualEntryWiring, registerMarketAnalysisIpc } from '../catalogs/analysisRunIpc'
import type { ProductAgentPlatformDeps } from '@platform/desktop/main/productAgentPlatformWiring'
import { currentCapabilityQueryDispatch } from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import { currentPlatformAnalysisRuntime } from '@platform/desktop/main/analysisRuntimeAssembly'

import { sentimentOnSourceEnabledChanged, sentimentOptionSkewProbe } from '@capabilities/sentiment'
import { eventWatchOnSourceEnabledChanged, eventWatchReadPorts, eventWatchRefreshSourceToggles, eventWatchSyncCalendarSchedules } from '@capabilities/event-watch'
import { macroResearchSyncPolicyPathSchedules } from '@capabilities/macro-research'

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

export function registerServices(deps: ProductBootstrapDependencies): void {
  const register: ProductIpcRegistrar = deps.register
  const platformFetch = deps.platformFetch ?? (() => { throw new Error('market-intelligence-platform-fetch-required') })
  // AI 轮次端口（§9.7.2 的 AgentTurnPort）随殿端口装配在 registerProductAgentHallPorts 注册。
  const intelligenceModule = getIntelligenceModule(deps.jobRuntime, {
    ...(deps.log ? { log: deps.log } : {}), ...(deps.readPlatformPage === undefined ? {} : { readPlatformPage: deps.readPlatformPage }),
    getProviderState: deps.getProviderState, getAppLanguage: deps.getAppLanguage,
    getTimeZone: deps.getTimeZone,
    eventBusRuntime: deps.eventBusRuntime,
    platformFetch,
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
    // 读者一拨开关：期权偏斜、日历/宏观作业按各自能力的回调重排期；
    // 通用采集作业与宏观市场、DXY、Nasdaq 100 那几条不由这里管：它们的闸是服务里的同一处。
    onSourceEnabledChanged: (sourceId) => {
      sentimentOnSourceEnabledChanged(sourceId)
      eventWatchOnSourceEnabledChanged(sourceId)
      if (sourceId === 'policy-path-market') void macroResearchSyncPolicyPathSchedules()
    },
    ...(deps.capturePoster === undefined ? {} : { capturePoster: deps.capturePoster })
  })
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
  // 统一期权偏斜运行时（sentiment configure）的连接探针接给「数据源 → Deribit 期权 → 测试连接」。
  intelligenceModule.sourcesService.setSourceConnectionProbe('deribit-options', async () => {
    const probe = sentimentOptionSkewProbe()
    const outcome = probe === undefined ? undefined : await probe()
    return { ok: outcome?.state === 'available' }
  })
  if (currentPlatformAnalysisRuntime() === undefined) registerMarketAnalysisIpc(register, intelligenceModule.marketAnalysisRuntime.repository, {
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
    queryModuleSignalRead: async (input) =>
      currentCapabilityQueryDispatch()?.queryModuleSignalRead(input) ?? { state: 'unavailable', failureCode: 'contract-invalid' }
  })
  intelligenceModule.bindCalendarStandardWriteLayer(() => eventWatchReadPorts.calendarBackend()?.writeLayer as never)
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
}
