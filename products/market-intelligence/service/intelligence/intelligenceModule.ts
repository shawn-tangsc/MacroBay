import { sourceServices } from '@capabilities/data-sources'
const { createSourceProfileStore } = sourceServices
import { join } from 'node:path'
import { readFile } from 'node:fs/promises'

import type { JobRuntime, ManagedWorkerRuntime } from '@platform/jobs'
import { createManagedWorkerRuntime } from '@platform/jobs'
import type { NotificationSubmitOutcome, NotificationSubmitRequest } from '@platform/notifications/contracts/notificationSubmitContracts'
import { registerAlarmCascadePairs } from '@platform/notifications/runtime/notificationAlarmCascade'
import { SOURCE_ALARM_CASCADE_PAIRS } from '../../catalogs/notificationEventKeys'
import { createStructuredModelInvocationService } from '@platform/ai/invocation/structuredModelInvocation'
import { firstReboundSingletonHook } from './intelligenceModuleHooks'
import { app } from 'electron'

import { createIntelligenceArchiveService } from '@capabilities/data-sources'
import type { IntelligencePipeline } from '@capabilities/data-sources'
import { createIntelligenceReplayService } from '@capabilities/data-sources'
import type { IntelligenceSourcesService } from './intelligenceModuleStores'
import { createMarketIntelligencePublicQueryService } from '../../public-query/publicQueryService'
import { createIntelligenceTranslationService } from '@capabilities/data-sources'
import { createDefaultTranslationSettings } from '@capabilities/data-sources'
import { createRawRecordStore } from '@capabilities/data-sources'
import {
  createNewsSentimentSettingsStore, createNewsSentimentSqliteStore, createNewsSentimentEnrichmentService,
  sanitizeIntelligenceText, createNewsSentimentScoringService, createNewsSentimentQuery
} from '@capabilities/intelligence'
import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import { configureAnalysisAuthors, registerAnalysisAuthorForRole } from '@platform/ai/analysis-run/run/authors'
import { analysisAuthorZodiacKeys, analysisRoleForTrigger, analysisRoleForZodiacKey } from '../../catalogs/agentRoleCatalog'
import { analysisAllowedToolsFor } from '@capabilities/intelligence'
import { buildAnalysisTaskMessages } from '@capabilities/intelligence'
import { createManualMacroReadsFor, type ManualMacroReads } from '@capabilities/macro-research'
import { createPolicyPathContextRead } from '@capabilities/macro-research'
import { randomUUID } from 'node:crypto'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'
import type { PolicyPathQueryService } from '@capabilities/macro-research'
import type { NewsSentimentSettings, NewsSentimentSettingsView } from '@capabilities/intelligence'
import { intelligenceHttpRequest } from '@capabilities/data-sources'
import { INTELLIGENCE_REPLAY_WINDOW_JOB } from '@capabilities/data-sources'
import { registerMarketAnalysisRuntime, type MarketAnalysisRuntime } from '../../catalogs/registerMarketAnalysisRuntime'
import { createMacroCalendarEvidenceArchive } from '@capabilities/event-watch'
import { createCapitalConditionsSourceIntegration } from '@capabilities/funds-ledger'
import {
  createDailyBriefingAiSettingsJsonStorage,
  createDailyBriefingAiSettingsService,
  createDailyBriefingAiSettingsStore,
  createDailyBriefingSettingsService,
  createEditionLanguageSettingsJsonStorage,
  createEditionLanguageSettingsService,
  type DailyBriefingSettingsService
} from '@capabilities/briefing'
import { createSourceRequestGovernanceQueue } from '@capabilities/data-sources'
import { zeroXRouterSourcePolicy } from '@capabilities/data-sources'
import { createZeroXRouterCalendarEvidenceAdmissionService } from '@capabilities/event-watch'
import type { MacroMarketRuntime } from '@capabilities/market-watch'
import type { DashboardFeedStatusQuery } from '@capabilities/market-watch'
import type { GoldLiveRuntime } from '@capabilities/market-watch'
import { macroMarketPolicy } from '@capabilities/market-watch'
import { requestZeroXRouterCalendarJsonBody } from '@capabilities/data-sources'
import { INTELLIGENCE_PRODUCT_ID as PRODUCT_ID, type IntelligenceModulePlatformHooks } from './intelligenceModuleContracts'
import {
  currentReaderTimeZone,
  getIntelligenceProductDataDir,
  getModulePlatformHooks,
  setModulePlatformHooks,
  shellTimeZone
} from './intelligenceModuleEnvironment'
import { createIntelligenceStores } from './intelligenceModuleStores'
import { createIntelligenceMarketData } from './intelligenceModuleMarketData'
import { createIntelligenceNewsSentiment } from './intelligenceModuleNewsSentiment'
import { createIntelligenceRuntimes } from './intelligenceModuleRuntimes'
import { createCalendarStandardWritePort, type CalendarStandardWriteLayerReader } from '@capabilities/event-watch'
import { createIntelligenceStartup } from './intelligenceModuleStartup'

/* 产品 id、启动 bundle 标记、原始记录补跑策略、平台 hooks 类型 → `intelligenceModuleContracts.ts`（M1）。
   hooks 类型从原路径**再导出**：`newsSentimentServices.ts` 等调用的 import 路径一个字没变。 */
export type { IntelligenceModulePlatformHooks } from './intelligenceModuleContracts'

/** 标准表写失败的 late-bound 读口；细节见 `intelligenceModuleCalendarWritePort`。 */
const calendarWritePort = createCalendarStandardWritePort()
export type IntelligenceModule = {
  /** 模块启动链的完成信号（默认源迁移 → 会话归位 → 补跑 → 恢复）；一次性工作挂这里，别用微任务。 */
  startupReady: Promise<void>
  pipeline: IntelligencePipeline
  sourcesService: IntelligenceSourcesService
  translationService: ReturnType<typeof createIntelligenceTranslationService>
  newsSentiment: {
    store?: ReturnType<typeof createNewsSentimentSqliteStore>
    settingsStore: ReturnType<typeof createNewsSentimentSettingsStore>
    enrichment?: ReturnType<typeof createNewsSentimentEnrichmentService>
    scoring?: ReturnType<typeof createNewsSentimentScoringService>
    query?: ReturnType<typeof createNewsSentimentQuery>
    settings: {
      get: () => Promise<NewsSentimentSettingsView>
      save: (patch: Partial<NewsSentimentSettings>) => Promise<NewsSentimentSettingsView>
    }
    /**
     * 读者点「重新抓取所有正文」时的存储入口：库正常就清空重抓；库打不开就先隔离现场再建新库。
     * 返回被隔离的副本路径（没有现场时为 undefined），界面据此说清发生了什么。
     */
    rebuildStorage: () => { quarantinedCopy?: string }
  }
  workerRuntime: ManagedWorkerRuntime
  replayService: ReturnType<typeof createIntelligenceReplayService>
  archiveService: ReturnType<typeof createIntelligenceArchiveService>
  publicQueryService: ReturnType<typeof createMarketIntelligencePublicQueryService>
  rawRecordStore: ReturnType<typeof createRawRecordStore>
  macroCalendarEvidenceArchive: ReturnType<typeof createMacroCalendarEvidenceArchive>
  macroCalendarEvidenceReady: boolean
  capitalConditions: ReturnType<typeof createCapitalConditionsSourceIntegration>
  requestGovernanceQueue: ReturnType<typeof createSourceRequestGovernanceQueue>
  sourceProfileStore: ReturnType<typeof createSourceProfileStore>
  crossAssetProfiles: Pick<ReturnType<typeof createSourceProfileStore>, 'getProfile' | 'resolveProfile'>
  /**
   * The credential behind a source profile's `credentialRef`, for a collector that lives outside this
   * module. It returns the record the profile points at — never a masked view — so the caller must
   * treat any URL it builds with it as credential material. The real Nasdaq 100 index feed is the one
   * such caller today; it reads the same key the real dollar index reads, and it never logs it.
   */
  sourceCredentials: { getByRef: (credentialRef: string) => Promise<Readonly<{ apiKey?: string }> | null> }
  zeroXRouterCalendarEvidenceAdmission: ReturnType<typeof createZeroXRouterCalendarEvidenceAdmissionService>
  calendarManualDependencies: {
    getApiKey: () => Promise<string | undefined>
    readReadiness: () => Promise<{ enabled: boolean; hasCredential: boolean }>
    requestJsonBody: typeof requestZeroXRouterCalendarJsonBody
  }
  marketAnalysisRuntime: MarketAnalysisRuntime
  /** 宏观抽屉两个动作的服务层（常驻组、输入前置、按 runId 推送）。 */
  manualMacroReads: ManualMacroReads
  /** The credentialed macro-market series (synthetic dollar, gold, offshore yuan, stablecoin peg). */
  /**
   * 带凭据的取文通道（key 由模块内部的 profile/credential 存储解析，**永远不出模块**）。
   *
   * 暴露它是因为「读官方序列」这类只读取数需要一个凭据出口，而另建一套读凭据的路迟早与这份漂开。
   * 只加这一个方法：pipeline 里已有的 `fetchText` 用法不动。
   */
  fetchText: (url: string, sourceId: string) => Promise<string>
  macroMarket: MacroMarketRuntime
  /** Whether that source can spend a credit right now: the reader enabled it and a key is stored. */
  macroMarketReadiness: () => Promise<{ enabled: boolean; hasCredential: boolean }>
  /**
   * The reader's switches and the last collection's verdict for every source the dashboard's macro and
   * cross-asset rows actually read. Read-only, and the credential leaves as a boolean.
   */
  dashboardFeedStatus: Pick<DashboardFeedStatusQuery, 'status'>
  /** 通知提交口（平台注入）：装配层用它给「品种被永久拒绝」这类事件发一次提醒（用户 2026-11-16）。 */
  submitNotification?: (request: NotificationSubmitRequest) => Promise<NotificationSubmitOutcome>
  setPolicyPathQuery: (query: PolicyPathQueryService) => void
  /** 绑定写入层读口；`sourcesService` 取视图时现读，不缓存。 */
  bindCalendarStandardWriteLayer: (read: CalendarStandardWriteLayerReader) => void
  /** The gold price stream. Reads only: it never appends to the macro-market series store. */
  macroMarketLive: GoldLiveRuntime
  /** 兼容旧日历工具读口：日报能力自建运行时里的同一份设置文件。 */
  dailyBriefingAiSettings: DailyBriefingSettingsService
  structuredModelInvocation: ReturnType<typeof createStructuredModelInvocationService>
}

let intelligenceModule: IntelligenceModule | null = null

export function getIntelligenceModule(
  jobRuntime: JobRuntime,
  platformHooks?: IntelligenceModulePlatformHooks
): IntelligenceModule {
  // The module is a singleton and captures its dependencies when it is built. A second set of hooks
  // therefore has no effect on what was already wired — for months that looked like a
  // reconfiguration and silently did nothing. Repeat calls may omit hooks or repeat the same
  // platform fetch; anything else is a wiring bug and fails here instead of turning into an
  // occasional crash at startup. The message names the field; without it the reader must diff
  // eighteen hooks by hand.
  if (intelligenceModule) {
    const rebound = firstReboundSingletonHook(platformHooks, getModulePlatformHooks())
    if (rebound) throw new Error(`intelligence-module-hooks-already-bound: ${rebound}`)
    return intelligenceModule
  }
  if (!platformHooks) throw new Error('intelligence-module-hooks-required')
  setModulePlatformHooks(platformHooks)
  // 来源两条报警的根源—从属：装配期登记一次（平台只认自己命名的对，产品事件对由产品注册）。
  registerAlarmCascadePairs(SOURCE_ALARM_CASCADE_PAIRS)

  {
    // 局部入参已在上面的 `if (!platformHooks) throw` 之后收窄；状态里那份给 `shellTimeZone` 等只读口用。
    const hooks = platformHooks
    const dataDir = getIntelligenceProductDataDir()
    const getAppLanguage = hooks?.getAppLanguage ?? (async () => 'zh-CN' as const)
    const stores = createIntelligenceStores({
      dataDir,
      getAppLanguage,
      timeZone: shellTimeZone,
      ...(hooks?.eventBusRuntime === undefined ? {} : { eventBusRuntime: hooks.eventBusRuntime }), ...(hooks?.submitNotification === undefined ? {} : { submitNotification: hooks.submitNotification }),
      ...(hooks?.clearAlarmByIdentity === undefined ? {} : { clearAlarmByIdentity: hooks.clearAlarmByIdentity }),
      ...(hooks?.log === undefined ? {} : { log: hooks.log })
    })
    /* 名字在这里解构出来：下文近百处引用一个字没改。 */
    const {
      profileStore, rawRecordStore, macroCalendarEvidenceArchive, macroCalendarEvidenceMigration,
      translationStorage, credentialStore, fetchText, pipeline, macroMarketStore
    } = stores
    const marketData = createIntelligenceMarketData({
      jobRuntime,
      dataDir,
      profileStore,
      credentialStore,
      pipeline, macroMarketStore,
      macroCalendarEvidenceArchive,
      platformFetch: hooks.platformFetch,
      timeZone: shellTimeZone,
      ...(hooks?.submitNotification === undefined ? {} : { submitNotification: hooks.submitNotification }),
      ...(hooks.createPlatformWebSocket === undefined ? {} : { createPlatformWebSocket: hooks.createPlatformWebSocket }),
      ...(hooks?.log === undefined ? {} : { log: hooks.log })
    })
    /* 名字在这里解构出来：下文引用一个字没改。 */
    const {
      requestGovernanceQueue, fundingRateHistoryStore, perpetualPositioningStore, fundingRateHistoryRefresh,
      openInterestWithSignals, macroMarket, macroMarketLive, zeroXRouterCredential, cryptoEtfCredential,
      dashboardFeedStatus, zeroXRouterCalendarEvidenceAdmission, resolveEtfFactSource, etfCurrentStateRefresh,
      capitalConditions, capitalConditionsQuery, cryptoEtfFlowClient, capitalConditionsHistoryHttp
    } = marketData
    const workerRuntime = createManagedWorkerRuntime()
    const structuredModelInvocation = createStructuredModelInvocationService({
      getProviderState:
        hooks?.getProviderState ??
        (async () => {
          throw new Error('Model service is unavailable.')
        }),
      fetch: hooks.platformFetch as unknown as typeof fetch
    })
    const translationService = createIntelligenceTranslationService({
      storage: translationStorage,
      pipeline,
      jobRuntime,
      structuredModelInvocation,
      getAppLanguage,
      productId: PRODUCT_ID,
      getSourceDefinition: getIntelligenceSourceDefinition,
      sanitizeText: sanitizeIntelligenceText
    })
    const newsSentiment = createIntelligenceNewsSentiment({
      dataDir,
      pipeline,
      structuredModelInvocation,
      profileStore,
      hooks
    })
    /* 表面读它；重建与作业依赖都在 M5 那个工厂里消费整份。 */
    const { newsSentimentExposure } = newsSentiment
    const runtimes = createIntelligenceRuntimes({
      jobRuntime,
      ...(hooks.recordDragonHall === undefined ? {} : { recordDragonHall: hooks.recordDragonHall }),
      dataDir,
      timeZone: shellTimeZone,
      getAppLanguage,
      pipeline,
      rawRecordStore,
      translationService,
      capitalConditions,
      capitalConditionsQuery,
      fundingRateHistoryStore,
      perpetualPositioningStore,
      etfCurrentStateRefresh,
      fundingRateHistoryRefresh,
      openInterestWithSignals,
      newsSentiment,
      profileStore,
      workerRuntime,
      credentialStore,
      requestGovernanceQueue,
      structuredModelInvocation,
      readStandardWriteFailures: calendarWritePort.readFailures,
      hooks
    })
    /* 名字在这里解构出来：表面与启动链引用一个字没改。 */
    const { archiveService, replayService, publicQueryService, marketAnalysisRuntime, sourcesService, modelNetworkReadiness } = runtimes
    /* VIX 那条线的只读读取器（用户 2026-12-13）：宏观库日频 series 最近 60 天，卡片自己按窗口裁。 */
    publicQueryService.setVixRecentReader(() => [...macroMarketStore.series('vix', Date.now() - 60 * 86_400_000, Date.now())].reverse())
    const manualMacroReads = createManualMacroReadsFor({ runtime: marketAnalysisRuntime, now: () => new Date().toISOString(), idFactory: () => randomUUID(),
      queryMacroRatesSnapshot: () => publicQueryService.queryMacroRatesSnapshot(),
      queryPolicyPath: (asOf: string) => publicQueryService.queryPolicyPath({ asOf }) })
    const startup = createIntelligenceStartup({
      jobRuntime,
      dataDir,
      profileStore,
      sourcesService,
      marketAnalysisRuntime, modelNetworkReadiness,
      hooks
    })
    const { startupReady } = startup
    // Best-effort seed: `readSettings` already falls back to defaults when the file is absent, so
    // a failed write during shutdown must not surface as an unhandled rejection.
    void (async () => {
      const settingsPath = join(dataDir, 'intelligence-translation-settings.json')
      try {
        await readFile(settingsPath, 'utf8')
      } catch {
        await translationStorage.writeSettings(createDefaultTranslationSettings(await getAppLanguage()))
      }
    })().catch(() => undefined)
    // 旧日历工具仍经 `wireCalendarReadings` 读日报 AI 设置视图；真正的日报运行时已归 briefing 能力，
    // 这里只保留同一份设置文件的只读服务，待 event-watch 统一后删除。
    const dailyBriefingAiSettings = createDailyBriefingAiSettingsService({
      store: createDailyBriefingAiSettingsStore(
        createDailyBriefingAiSettingsJsonStorage(join(dataDir, 'daily-briefing-settings.json')),
        () => new Date().toISOString()
      )
    })
    const dailyBriefingLanguageSettings = createEditionLanguageSettingsService({
      storage: createEditionLanguageSettingsJsonStorage(join(dataDir, 'daily-briefing-language-settings.json')),
      uiLanguage: getAppLanguage
    })
    const dailyBriefingSettings = createDailyBriefingSettingsService({
      ai: dailyBriefingAiSettings,
      language: dailyBriefingLanguageSettings
    })
    // 已切模块：定时盘口由酉鸡写、日历发布与国债/利率路径由辰龙写、重点舆情由申猴写
    // （2026-12-07 补上；其余模块按顺序逐个登记，不批量切）。
    // 每个角色各一枚作者、各解各的运行时：登记点里写死一个触发键会让别的角色署错名（2026-12-06）。
    configureAnalysisAuthors({
      roleForZodiacKey: analysisRoleForZodiacKey,
      roleForTrigger: analysisRoleForTrigger,
      allowedToolsFor: analysisAllowedToolsFor,
      buildTaskMessages: buildAnalysisTaskMessages
    })
    for (const zodiacKey of analysisAuthorZodiacKeys) {
      registerAnalysisAuthorForRole({
        zodiacKey,
        timeoutMs: 600_000,
        resolveRuntime: async (role) => {
          const runtime = await resolveAnalysisAuthorRuntime(role.agentId)
          return runtime === undefined ? undefined : { port: runtime.port, botId: runtime.botId }
        }
      })
    }
    intelligenceModule = {
      startupReady,
      pipeline,
      workerRuntime,
      archiveService,
      replayService,
      translationService,
      newsSentiment: newsSentimentExposure,
      sourcesService,
      publicQueryService,
      rawRecordStore,
      macroCalendarEvidenceArchive,
      macroCalendarEvidenceReady: macroCalendarEvidenceMigration.state !== 'unavailable',
      capitalConditions,
      requestGovernanceQueue,
      zeroXRouterCalendarEvidenceAdmission,
      sourceProfileStore: profileStore,
      crossAssetProfiles: { getProfile: sourceId => profileStore.getProfile(sourceId), resolveProfile: sourceId => profileStore.resolveProfile(sourceId) },
      sourceCredentials: { getByRef: credentialRef => credentialStore.getByRef(credentialRef as never) },
      calendarManualDependencies: {
        getApiKey: async () => (await zeroXRouterCredential())?.apiKey,
        readReadiness: async () => ({ enabled: (await profileStore.resolveProfile(zeroXRouterSourcePolicy.sourceId)).enabled,
          hasCredential: Boolean((await zeroXRouterCredential())?.apiKey) }),
        requestJsonBody: requestZeroXRouterCalendarJsonBody
      },
      marketAnalysisRuntime,
      manualMacroReads,
      fetchText,
    macroMarket,
      // One reader for the source's own switch and credential, built from the same profile and
      // credential stores the collector reads, so the dashboard cannot disagree with the collector.
      macroMarketReadiness: async () => {
        const profile = await profileStore.resolveProfile(macroMarketPolicy.sourceId)
        const credential = profile.credentialRef ? await credentialStore.getByRef(profile.credentialRef as never) : null
        return { enabled: profile.enabled === true, hasCredential: Boolean(credential?.apiKey) }
      },
      macroMarketLive, structuredModelInvocation, dashboardFeedStatus,
      dailyBriefingAiSettings: dailyBriefingSettings,
      setPolicyPathQuery: (query: PolicyPathQueryService) => {
        // 包装的判据在能力包 `createPolicyPathContextRead`（源关掉回答 disabled），这里只绑一次。
        publicQueryService.setPolicyPathQuery({
          read: createPolicyPathContextRead({
            query,
            isSourceEnabled: async () => (await profileStore.resolveProfile('policy-path-market')).enabled
          })
        })
      },
      /* 写入层读口：装配根在日历后端建好之后绑；绑之前视图里不出现写失败字段。 */
      bindCalendarStandardWriteLayer: calendarWritePort.bind
    }
  }
  return intelligenceModule
}

export function resetIntelligenceModuleForTests(): void {
  intelligenceModule?.requestGovernanceQueue.close()
  intelligenceModule?.marketAnalysisRuntime.dispose()
  intelligenceModule = null
  setModulePlatformHooks(undefined)
}


export { PRODUCT_ID as INTELLIGENCE_PRODUCT_ID, INTELLIGENCE_REPLAY_WINDOW_JOB }
export { currentReaderTimeZone, getIntelligenceProductDataDir } from './intelligenceModuleEnvironment'
