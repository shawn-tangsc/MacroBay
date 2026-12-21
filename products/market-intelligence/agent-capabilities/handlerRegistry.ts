import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../service/intelligence/intelligenceModule'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  ProductAgentToolHandler,
  ProductAgentToolHandlerRegistration
} from '@platform/ai/product-tools/productAgentToolBootstrapContracts'

import { intelligenceAgentCapabilities, type CapabilityId } from './capabilityCatalog'
import type {
  GuardedHandler,
  IntelligenceAgentCapability,
  ToolCallContext
} from '@platform/ai/product-tools/capabilityTypes'
import { createAgentChangeLog, type AgentChangeLog } from '@platform/ai/product-tools/agentChangeLog'
import { currentReaderTimeZone, getIntelligenceProductDataDir } from '../service/intelligence/intelligenceModule'
import { registerIntelligenceProductTools } from '../product-tools/registerIntelligenceProductTools'
import { isGuardedHandler, wrapProductToolHandler } from '@platform/ai/product-tools/wrapProductToolHandler'
import { runAuditedWrite } from '@platform/ai/product-tools/writeAudit'
import type { CrossAssetOps, MacroCalendarOps } from './operationFacades'
import {
  setCalendarToolDeps,
  readCalendarProviderSnapshot,
  readCalendarReleaseTimeSnapshot,
  readCalendarRevisionSnapshot,
  handleSearchReleaseValue as handleCapabilitySearchReleaseValue,
  type SearchReleaseValueOutput
} from '@capabilities/event-watch'
import { getModulePlatformHooks } from '../service/intelligence/intelligenceModuleEnvironment'
import { getIntelligenceService } from '../ipc/registerIntelligenceIpc'
import {
  handleConfigureIntelligenceSource as handleConfigureIntelligenceSourceCapability,
  handleOperateIntelligenceSource as handleOperateIntelligenceSourceCapability,
  handleRequestSourceCredential as handleRequestSourceCredentialCapability,
  type SourceWriteHandlerDeps
} from '@capabilities/data-sources'
import { handleConfigureTranslation as handleConfigureTranslationCapability } from '@capabilities/data-sources'
import { intelligenceWriteActionRules } from './writeCapabilitySchemas'
import { allIntelligenceAgentCapabilities } from './capabilityToolCatalog'
import { allAgentRoles } from '../catalogs/agentRoleCatalog'
import { handleGetAgentRoster as handlePlatformGetAgentRoster } from '@platform/agent-hall'
import {
  createPriceCandlesAccess,
  readCrossAssetFailure,
  type PriceCandlesAccess,
  setConfigureCrossAssetWriteToolDeps,
  setCrossAssetSnapshotToolPort,
  setDashboardFeedStatusToolReader,
  setMarketDivergenceToolReader,
  setPriceCandlesToolAccess
} from '@capabilities/market-watch'
import { setCapitalConditionsToolReader } from '@capabilities/funds-ledger'
import {
  setFearGreedSnapshotToolReader,
  setSentimentOptionsCardTimeZoneReader,
  setSentimentOptionsCardToolReader,
  setSentimentQueryToolPort
} from '@capabilities/sentiment'
import {
  setFundingRateHistoryToolReader,
  setOpenInterestHistoryToolReader
} from '@capabilities/derivatives'
import {
  handleGetDailyPulseWithDeps,
  handleGetIntelligenceTimelineWithDeps,
  handleGetLatestConclusionWithDeps,
  setIntelligenceCapabilitiesCatalogPort,
  setIntelligenceQueryToolsPort,
  setIntelligenceReadToolsPort,
  setIntelligenceSourceOpsToolsPort,
  setNewsMaterialItemResolver,
  setNewsMaterialsToolReader,
  setNewsSentimentQueryPort,
  type NewsMaterialReadResult
} from '@capabilities/intelligence'
import { allSources } from '@capabilities/data-sources/browser'

const PRODUCT_ID = 'market-intelligence'

type ReadHandlerDeps = {
  /** 按需取一段 K 线：唯一实现，handler 不自己拼请求。装配处必给；测试里的其他 handler 可不给。 */
  priceCandles?: PriceCandlesAccess
  jobRuntime: JobRuntime
  /** Built once by the composition root; handlers never reach for the singleton themselves. */
  intelligenceModule: IntelligenceModule
  getAppLanguage: () => Promise<AppLanguage>
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /**
   * 新闻素材读口（2026-12-13）：**现取现用**——评分库会重建换实例，不缓存 store 本身。
   * 三态：materials / empty / unreadable；工具据此分别说「取到」「没有这条素材」「读不到素材库」。
   * 不注入时 handler 走懒加载兜底（按数据目录自己开库）。
   */
  newsMaterials?: (itemId: string) => NewsMaterialReadResult
}

const DOMAIN_ORDER: readonly import('@platform/ai/product-tools/capabilityTypes').CapabilityDomain[] = [
  'query',
  'source-config',
  'calendar',
  'translation',
  'cross-asset',
  'operations'
]

/** Everything a write handler may reach; produced once per registration. */
export type WriteHandlerDeps = {
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /** Lazily opens the product's audit store; a test may hand back its own instance. */
  openChangeLog: () => AgentChangeLog
}

export type IntelligenceAgentToolHandlerDeps = {
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  getAppLanguage?: () => Promise<AppLanguage>
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  /** 新闻素材读口（现取现用）：store 由装配根给，handler 不自己开库。 */
  newsMaterials?: (itemId: string) => import('@capabilities/intelligence').NewsMaterialReadResult
  /** Test seam; production opens the product-owned audit store lazily on the first write. */
  changeLog?: AgentChangeLog
}

type HandlerFactoryDeps = {
  newsMaterials?: (itemId: string) => import('@capabilities/intelligence').NewsMaterialReadResult
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  getAppLanguage: () => Promise<AppLanguage>
  adapterHandlers: ReadonlyMap<string, ProductAgentToolHandlerRegistration>
  writeDeps: WriteHandlerDeps
}

type HandlerFactory = (deps: HandlerFactoryDeps) => ProductAgentToolHandler

/**
 * The closed mapping from capability id to product code (design 152 §2.1).
 *
 * `Record<CapabilityId, HandlerFactory>` is the compile-time half of the anti-drift mechanism: a
 * capability without a factory, or a factory without a capability, is a type error. The ten
 * pre-existing adapters are collected from `registerIntelligenceProductTools` rather than rewritten,
 * so their own tests keep covering them.
 */
const handlerFactories: Record<CapabilityId, HandlerFactory> = {
  // 人工追问 / 现场核数用：某期缺的那个值去网上核回来（自动回补不经过 agent，另有服务函数直调）。
  search_release_value: read(handleSearchReleaseValue),
  get_agent_roster: read(handleAgentRoster),
  configure_intelligence_source: write(handleConfigureIntelligenceSource),
  operate_intelligence_source: write(handleOperateIntelligenceSource),
  configure_translation: write(handleConfigureTranslation),
  request_source_credential: write(handleRequestSourceCredential)
}

/** A capability without a handler binding cannot be registered at all. */
export function assertCapabilityRegistration(
  capability: Pick<IntelligenceAgentCapability, 'id' | 'handlerId'>
): void {
  if (typeof capability.handlerId !== 'string' || capability.handlerId.trim().length === 0) {
    throw new Error(`Capability "${capability.id}" declares no handlerId.`)
  }
}

export function registerIntelligenceAgentToolHandlers(
  register: (registration: ProductAgentToolHandlerRegistration) => void,
  deps: IntelligenceAgentToolHandlerDeps
): void {
  const getAppLanguage = deps.getAppLanguage ?? (async () => 'zh-CN' as const)

  const adapterHandlers = new Map<string, ProductAgentToolHandlerRegistration>()
  registerIntelligenceProductTools(
    (registration) => adapterHandlers.set(registration.handlerId, registration),
    deps.jobRuntime,
    deps.intelligenceModule
  )

  // One audit store per registration, opened on the first write that needs it rather than at boot.
  let openedChangeLog: AgentChangeLog | undefined
  const openChangeLog = (): AgentChangeLog => {
    if (deps.changeLog) return deps.changeLog
    openedChangeLog ??= createAgentChangeLog(
      join(getIntelligenceProductDataDir(), 'agent-change-log.sqlite'),
      { tableName: 'intelligence_agent_change_log' }
    )
    return openedChangeLog
  }
  const writeDeps: WriteHandlerDeps = {
    jobRuntime: deps.jobRuntime,
    intelligenceModule: deps.intelligenceModule,
    macroCalendarOps: deps.macroCalendarOps,
    crossAssetOps: deps.crossAssetOps,
    openChangeLog
  }
  // 日历三个工具已由能力 manifest 声明（生成 capabilityTools 注册）；这里把产品装配的
  // 日历动作端口、审计与查询服务绑给能力包 handler，未绑定时能力侧 fail-closed。
  setCalendarToolDeps({
    read: {
      getAppLanguage,
      macroCalendarOps: deps.macroCalendarOps,
      intelligenceModule: {
        get publicQueryService() { return deps.intelligenceModule.publicQueryService }
      }
    },
    write: {
      macroCalendarOps: deps.macroCalendarOps,
      runAuditedWrite: (call) => runAuditedWrite({ ...call, deps: writeDeps }),
      readProviderSnapshot: (providerId) => readCalendarProviderSnapshot(deps.macroCalendarOps, providerId),
      readReleaseTimeSnapshot: (eventKey) => readCalendarReleaseTimeSnapshot(deps.macroCalendarOps, eventKey),
      readRevisionSnapshot: () => readCalendarRevisionSnapshot(deps.macroCalendarOps)
    }
  })

  // 按需取数：能力口与唯一实现之间只这一处接线；库与凭据在第一次提问时才用（启动不建连接）。
  const priceCandles = createPriceCandlesAccess({
    // 注册发生在启动期，不碰 Electron 的 app.getPath，也不碰模块端口；第一次真取数才解析。
    dataDir: () => getIntelligenceProductDataDir(),
    profileStore: { resolveProfile: (providerId) => deps.intelligenceModule.sourceProfileStore.resolveProfile(providerId) },
    credentialStore: { getByRef: (credentialRef) => deps.intelligenceModule.sourceCredentials.getByRef(credentialRef) }
  })
  setPriceCandlesToolAccess(priceCandles)
  setDashboardFeedStatusToolReader(() => deps.intelligenceModule.dashboardFeedStatus.status())
  let publicQuery: IntelligenceModule['publicQueryService'] | undefined
  const getPublicQuery = (): IntelligenceModule['publicQueryService'] => {
    publicQuery ??= deps.intelligenceModule.publicQueryService
    return publicQuery
  }
  setCapitalConditionsToolReader(input =>
    getPublicQuery().queryCapitalConditionsSnapshot(input as Parameters<IntelligenceModule['publicQueryService']['queryCapitalConditionsSnapshot']>[0]))
  setFearGreedSnapshotToolReader(input =>
    getPublicQuery().queryFearGreedSnapshot(input as Parameters<IntelligenceModule['publicQueryService']['queryFearGreedSnapshot']>[0]))
  setSentimentOptionsCardToolReader(input =>
    getPublicQuery().querySentimentOptionsCard(input as Parameters<IntelligenceModule['publicQueryService']['querySentimentOptionsCard']>[0]))
  setSentimentOptionsCardTimeZoneReader(currentReaderTimeZone)
  setSentimentQueryToolPort({
    querySentimentSnapshot: (input) => getPublicQuery().querySentimentSnapshot(
      input as Parameters<IntelligenceModule['publicQueryService']['querySentimentSnapshot']>[0]),
    querySentimentSeries: (input) => getPublicQuery().querySentimentSeries(
      input as Parameters<IntelligenceModule['publicQueryService']['querySentimentSeries']>[0])
  })
  setFundingRateHistoryToolReader(input =>
    getPublicQuery().queryFundingRateHistory(input as Parameters<IntelligenceModule['publicQueryService']['queryFundingRateHistory']>[0]))
  setOpenInterestHistoryToolReader(input =>
    getPublicQuery().queryOpenInterestHistory(input as Parameters<IntelligenceModule['publicQueryService']['queryOpenInterestHistory']>[0]))
  setMarketDivergenceToolReader(input =>
    getPublicQuery().queryMarketDivergence(input as Parameters<IntelligenceModule['publicQueryService']['queryMarketDivergence']>[0]))
  // 跨资产两个旧工具已由能力 manifest 声明：读工具的读口与写工具的跨资产动作端口在此绑一次，
  // 未绑定时能力侧 fail-closed（与日历工具同一接法）。
  // 包装壳只在真正调用时摸 crossAssetOps：注册期测试夹具不提供端口（访问即抛 proxy）。
  const crossAssetOps: CrossAssetOps = {
    acquire: () => deps.crossAssetOps.acquire(),
    renew: leaseId => deps.crossAssetOps.renew(leaseId),
    release: leaseId => deps.crossAssetOps.release(leaseId),
    refresh: leaseId => deps.crossAssetOps.refresh(leaseId),
    testInterface: () => deps.crossAssetOps.testInterface(),
    cancelInterfaceTest: () => deps.crossAssetOps.cancelInterfaceTest(),
    readConfiguration: () => deps.crossAssetOps.readConfiguration(),
    readLeaseState: () => deps.crossAssetOps.readLeaseState()
  }
  setCrossAssetSnapshotToolPort({
    queryCrossAssetSnapshot: input => getPublicQuery().queryCrossAssetSnapshot(input),
    readConfiguration: async () => {
      const configuration = await crossAssetOps.readConfiguration()
      return configuration.state === 'unknown'
        ? { state: 'unknown' as const, enabled: null }
        : configuration
    },
    readLeaseState: () => crossAssetOps.readLeaseState(),
    readFailure: () => readCrossAssetFailure()
  })
  setConfigureCrossAssetWriteToolDeps({
    crossAssetOps,
    openChangeLog
  })
  setNewsSentimentQueryPort(() => deps.intelligenceModule.newsSentiment.query)
  let fallbackNewsMaterials: ((itemId: string) => NewsMaterialReadResult) | undefined
  setNewsMaterialsToolReader(async (itemId) => {
    if (deps.newsMaterials !== undefined) return deps.newsMaterials(itemId)
    if (fallbackNewsMaterials === undefined) {
      const [{ createNewsMaterialReadAccess }, { getIntelligenceProductDataDir: getDataDir }] = await Promise.all([
        import('@capabilities/intelligence'),
        import('../service/intelligence/intelligenceModule')
      ])
      fallbackNewsMaterials = createNewsMaterialReadAccess({ dataDir: getDataDir })
    }
    return fallbackNewsMaterials(itemId)
  })
  setNewsMaterialItemResolver(({ title, publishedAt }) => {
    const store = deps.intelligenceModule.newsSentiment.store
    if (store === undefined) return { reason: '新闻库未接线' }
    try {
      const itemId = store.findItemIdByTitle({ title, publishedAt })
      return itemId === undefined ? {} : { itemId }
    } catch (error) {
      return { reason: error instanceof Error ? error.message : String(error) }
    }
  })
  setIntelligenceQueryToolsPort({
    queryRelatedEvents: (input) => getPublicQuery().queryRelatedEvents(
      input as Parameters<IntelligenceModule['publicQueryService']['queryRelatedEvents']>[0]),
    queryImpactTimeline: (input) => getPublicQuery().queryImpactTimeline(
      input as Parameters<IntelligenceModule['publicQueryService']['queryImpactTimeline']>[0]),
    getEvidenceExcerpt: (input) => getPublicQuery().getEvidenceExcerpt(
      input as Parameters<IntelligenceModule['publicQueryService']['getEvidenceExcerpt']>[0]),
    getSourceHealth: (input) => getPublicQuery().getSourceHealth(
      input as Parameters<IntelligenceModule['publicQueryService']['getSourceHealth']>[0])
  })
  setIntelligenceReadToolsPort({
    getIntelligenceTimeline: (input) =>
      handleGetIntelligenceTimelineWithDeps(input, { service: getIntelligenceService(deps.intelligenceModule) }),
    getLatestConclusion: (input) =>
      handleGetLatestConclusionWithDeps(input, {
        repository: deps.intelligenceModule.marketAnalysisRuntime.repository
      }),
    getDailyPulse: (input) =>
      handleGetDailyPulseWithDeps(input, {
        publicQueryService: deps.intelligenceModule.publicQueryService,
        newsSentiment: deps.intelligenceModule.newsSentiment,
        ...(deps.intelligenceModule.sourceProfileStore === undefined
          ? {}
          : { sourceProfileStore: deps.intelligenceModule.sourceProfileStore }),
        sourceDeclarations: () => allSources()
      })
  })
  setIntelligenceSourceOpsToolsPort({
    sourceRead: {
      productId: PRODUCT_ID,
      jobRuntime: deps.jobRuntime,
      sources: {
        getOperationsHealth: () => getIntelligenceService(deps.intelligenceModule).getOperationsHealth(),
        listDefinitions: () => deps.intelligenceModule.sourcesService.listDefinitions(),
        listProfiles: () => deps.intelligenceModule.sourcesService.listProfiles(),
        getDetail: (sourceId) => deps.intelligenceModule.sourcesService.getDetail(sourceId)
      }
    },
    get translationStatus() { return deps.intelligenceModule.translationService }
  })
  setIntelligenceCapabilitiesCatalogPort({
    getAppLanguage,
    domainOrder: DOMAIN_ORDER,
    capabilities: () => allIntelligenceAgentCapabilities
  })

  const registeredHandlerIds = new Set<string>()
  for (const capability of intelligenceAgentCapabilities) {
    assertCapabilityRegistration(capability)
    if (registeredHandlerIds.has(capability.handlerId)) {
      throw new Error(`Duplicate handlerId declared for capability "${capability.id}".`)
    }
    const factory = handlerFactories[capability.id]
    if (!factory) {
      throw new Error(`No handler factory for capability "${capability.id}".`)
    }
    const guarded: GuardedHandler = wrapProductToolHandler({
      capability,
      handle: factory({ ...(deps.newsMaterials === undefined ? {} : { newsMaterials: deps.newsMaterials }), jobRuntime: deps.jobRuntime, intelligenceModule: deps.intelligenceModule, getAppLanguage, adapterHandlers, writeDeps }),
      actionRules: intelligenceWriteActionRules[capability.id]
    })
    if (!isGuardedHandler(guarded) || guarded.capabilityId !== capability.id) {
      throw new Error(`Capability "${capability.id}" produced an unguarded handler.`)
    }
    registeredHandlerIds.add(capability.handlerId)
    register({
      productId: PRODUCT_ID,
      handlerId: capability.handlerId,
      handle: guarded.handle
    })
  }
}

function adapter(handlerId: string): HandlerFactory {
  return ({ adapterHandlers }) => {
    const registration = adapterHandlers.get(handlerId)
    if (!registration) {
      throw new Error(`No product handler adapter registered for "${handlerId}".`)
    }
    return registration.handle
  }
}

function read(handle: (input: unknown, deps: ReadHandlerDeps) => Promise<unknown>): HandlerFactory {
  return (deps) => (input) =>
    handle(input, {
      jobRuntime: deps.jobRuntime,
      intelligenceModule: deps.intelligenceModule,
      ...(deps.newsMaterials === undefined ? {} : { newsMaterials: deps.newsMaterials }),
      getAppLanguage: deps.getAppLanguage,
      macroCalendarOps: deps.writeDeps.macroCalendarOps,
      crossAssetOps: deps.writeDeps.crossAssetOps
    })
}

function handleAgentRoster(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handlePlatformGetAgentRoster(input, {
    getAppLanguage: deps.getAppLanguage,
    roles: allAgentRoles,
    catalog: allIntelligenceAgentCapabilities
  })
}

function write(
  handle: (input: unknown, deps: WriteHandlerDeps, context: ToolCallContext) => Promise<unknown>
): HandlerFactory {
  return (deps) => (input, context) => handle(input, deps.writeDeps, context)
}

function handleConfigureTranslation(
  input: unknown,
  deps: WriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  return handleConfigureTranslationCapability(input, {
    translationService: deps.intelligenceModule.translationService,
    audit: deps
  }, context)
}


function sourceWriteDepsOf(deps: WriteHandlerDeps): SourceWriteHandlerDeps {
  const service = deps.intelligenceModule.sourcesService
  return {
    productId: PRODUCT_ID,
    audit: deps,
    sourcesService: {
      listDefinitions: () => service.listDefinitions(),
      listProfiles: () => service.listProfiles(),
      saveProfile: (input) => service.saveProfile(input),
      setEnabled: (input) => service.setEnabled(input),
      runNow: (input) => service.runNow(input),
      testConnection: (input) => service.testConnection(input)
    },
    retryItemAssessment: (input) => getIntelligenceService(deps.intelligenceModule).retryItemAssessment(input)
  }
}

function handleConfigureIntelligenceSource(
  input: unknown,
  deps: WriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  return handleConfigureIntelligenceSourceCapability(input, sourceWriteDepsOf(deps), context)
}

function handleOperateIntelligenceSource(
  input: unknown,
  deps: WriteHandlerDeps,
  context: ToolCallContext
): Promise<unknown> {
  return handleOperateIntelligenceSourceCapability(input, sourceWriteDepsOf(deps), context)
}

function handleRequestSourceCredential(
  input: unknown,
  deps: WriteHandlerDeps,
  _context: ToolCallContext
): Promise<unknown> {
  return handleRequestSourceCredentialCapability(input, sourceWriteDepsOf(deps))
}

async function handleSearchReleaseValue(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<SearchReleaseValueOutput> {
  return handleCapabilitySearchReleaseValue(input, {
    hooks: getModulePlatformHooks(),
    getSettingsView: () => deps.intelligenceModule.dailyBriefingAiSettings.getView()
  })
}
