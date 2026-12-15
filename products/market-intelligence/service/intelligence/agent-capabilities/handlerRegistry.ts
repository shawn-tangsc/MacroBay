import { join } from 'node:path'

import type { JobRuntime } from '@platform/jobs'

import type { IntelligenceModule } from '../intelligenceModule'
import type { AppLanguage } from '@platform/settings/schema/appSettings'
import type {
  ProductAgentToolHandler,
  ProductAgentToolHandlerRegistration
} from '@platform/ai/agent-platform/productTools/productAgentToolBootstrapContracts'

import { intelligenceAgentCapabilities, type CapabilityId } from './capabilityCatalog'
import type {
  GuardedHandler,
  IntelligenceAgentCapability,
  ToolCallContext
} from './capabilityTypes'
import { createAgentChangeLog, type AgentChangeLog } from './changeLog'
import { getIntelligenceProductDataDir } from '../intelligenceModule'
import { registerIntelligenceProductTools } from '../product-tools/registerIntelligenceProductTools'
import { isGuardedHandler, wrapProductToolHandler } from './wrapProductToolHandler'
import type { CrossAssetOps, MacroCalendarOps } from './operationFacades'
import { handleConfigureCrossAssetInterface } from './crossAssetWriteHandlers'
import { handleOperateMacroCalendar } from './calendarWriteHandlers'
import {
  handleConfigureIntelligenceSource,
  handleOperateIntelligenceSource,
  handleRequestSourceCredential
} from './sourceWriteHandlers'
import { handleConfigureTranslation } from './translationWriteHandlers'
import type { WriteHandlerDeps } from './writeAudit'
import { intelligenceWriteActionRules } from './writeCapabilitySchemas'
import {
  handleDescribeIntelligenceCapabilities,
  handleGetCalendarState,
  handleGetCrossAssetSnapshot,
  handleGetDashboardFeedStatus,
  handleGetDailyPulse,
  handleGetLatestConclusion,
  handleGetIntelligenceTimeline,
  handleGetOperationsHealth,
  handleGetSourceDetail,
  handleGetTranslationStatus,
  handleListIntelligenceSources,
  handleQueryMacroCalendar,
  handleQueryNewsSentiment,
  handleGetNewsMaterial,
  handleGetNewsSentimentItem,
  type ReadHandlerDeps
} from './readHandlers'
import { handleGetAgentRoster } from './readRosterHandler'
import { handleGetPriceCandles } from './readPriceCandlesHandler'
import { createPriceCandlesAccess, type PriceCandlesAccess } from '../market-candles/priceCandlesAccess'
import { handleGetPolicyPath } from './readPolicyPathHandler'
import { handleSearchReleaseValue } from './searchReleaseValueHandler'
import {
  handleGetCapitalConditionsSnapshot,
  handleGetFearGreedSnapshot,
  handleGetFundingRateHistory,
  handleGetMarketDivergence,
  handleGetOpenInterestHistory,
  handleGetSentimentOptionsCard
} from './readDashboardFactHandlers'

const PRODUCT_ID = 'market-intelligence'

export type IntelligenceAgentToolHandlerDeps = {
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  getAppLanguage?: () => Promise<AppLanguage>
  macroCalendarOps: MacroCalendarOps
  crossAssetOps: CrossAssetOps
  policyPath?: { read: (input: { asOf: string }) => unknown | undefined }
  /** 新闻素材读口（现取现用）：store 由装配根给，handler 不自己开库。 */
  newsMaterials?: (itemId: string) => import('../store/newsMaterialReadAccess').NewsMaterialReadResult
  /** Test seam; production opens the product-owned audit store lazily on the first write. */
  changeLog?: AgentChangeLog
}

type HandlerFactoryDeps = {
  priceCandles: PriceCandlesAccess
  newsMaterials?: (itemId: string) => import('../store/newsMaterialReadAccess').NewsMaterialReadResult
  jobRuntime: JobRuntime
  intelligenceModule: IntelligenceModule
  getAppLanguage: () => Promise<AppLanguage>
  adapterHandlers: ReadonlyMap<string, ProductAgentToolHandlerRegistration>
  writeDeps: WriteHandlerDeps
  policyPath?: { read: (input: { asOf: string }) => unknown | undefined }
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
  get_market_analysis_context: adapter('market-intelligence.get-market-analysis-context'),
  get_macro_market_snapshot: adapter('market-intelligence.get-macro-market-snapshot'),
  get_macro_rates_snapshot: adapter('market-intelligence.get-macro-rates-snapshot'),
  get_square_hot_topics: adapter('market-intelligence.get-square-hot-topics'),
  get_policy_path: read(handleGetPolicyPath),
  // 人工追问 / 现场核数用：某期缺的那个值去网上核回来（自动回补不经过 agent，另有服务函数直调）。
  search_release_value: read(handleSearchReleaseValue),
  explain_figure: adapter('market-intelligence.explain-figure'),
  query_sentiment_snapshot: adapter('market-intelligence.query-sentiment-snapshot'),
  query_sentiment_series: adapter('market-intelligence.query-sentiment-series'),
  query_related_events: adapter('market-intelligence.query-related-events'),
  query_impact_timeline: adapter('market-intelligence.query-impact-timeline'),
  get_evidence_excerpt: adapter('market-intelligence.get-evidence-excerpt'),
  get_source_health: adapter('market-intelligence.get-source-health'),
  get_operations_health: read(handleGetOperationsHealth),
  list_intelligence_sources: read(handleListIntelligenceSources),
  get_source_detail: read(handleGetSourceDetail),
  get_intelligence_timeline: read(handleGetIntelligenceTimeline),
  query_macro_calendar: read(handleQueryMacroCalendar),
  get_calendar_state: read(handleGetCalendarState),
  query_news_sentiment: read(handleQueryNewsSentiment),
  get_news_sentiment_item: read(handleGetNewsSentimentItem),
  get_news_material: read(handleGetNewsMaterial),
  get_translation_status: read(handleGetTranslationStatus),
  get_cross_asset_snapshot: read(handleGetCrossAssetSnapshot),
  // 按需取一段 K 线：行情的唯一出口（其他 Bot 要美股历史只走这里，不各自打第三方）。
  get_price_candles: read(handleGetPriceCandles),
  get_dashboard_feed_status: read(handleGetDashboardFeedStatus),
  get_agent_roster: read(handleGetAgentRoster),
  get_capital_conditions_snapshot: read(handleGetCapitalConditionsSnapshot),
  get_fear_greed_snapshot: read(handleGetFearGreedSnapshot),
  get_funding_rate_history: read(handleGetFundingRateHistory),
  get_open_interest_history: read(handleGetOpenInterestHistory),
  get_market_divergence: read(handleGetMarketDivergence),
  get_sentiment_options_card: read(handleGetSentimentOptionsCard),
  get_daily_pulse: read(handleGetDailyPulse),
  get_latest_conclusion: read(handleGetLatestConclusion),
  describe_intelligence_capabilities: read(handleDescribeIntelligenceCapabilities),
  configure_intelligence_source: write(handleConfigureIntelligenceSource),
  operate_intelligence_source: write(handleOperateIntelligenceSource),
  operate_macro_calendar: write(handleOperateMacroCalendar),
  configure_translation: write(handleConfigureTranslation),
  configure_cross_asset_interface: write(handleConfigureCrossAssetInterface),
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
      join(getIntelligenceProductDataDir(), 'agent-change-log.sqlite')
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

  // 按需取数：能力口与唯一实现之间只这一处接线；库与凭据在第一次提问时才用（启动不建连接）。
  const priceCandles = createPriceCandlesAccess({
    // 注册发生在启动期，不碰 Electron 的 app.getPath，也不碰模块端口；第一次真取数才解析。
    dataDir: () => getIntelligenceProductDataDir(),
    profileStore: { resolveProfile: (providerId) => deps.intelligenceModule.sourceProfileStore.resolveProfile(providerId) },
    credentialStore: { getByRef: (credentialRef) => deps.intelligenceModule.sourceCredentials.getByRef(credentialRef) }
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
      handle: factory({ priceCandles, ...(deps.newsMaterials === undefined ? {} : { newsMaterials: deps.newsMaterials }), jobRuntime: deps.jobRuntime, intelligenceModule: deps.intelligenceModule, getAppLanguage, adapterHandlers, writeDeps, ...(deps.policyPath ? { policyPath: deps.policyPath } : {}) }),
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
      priceCandles: deps.priceCandles,
      jobRuntime: deps.jobRuntime,
      intelligenceModule: deps.intelligenceModule,
      ...(deps.newsMaterials === undefined ? {} : { newsMaterials: deps.newsMaterials }),
      getAppLanguage: deps.getAppLanguage,
      macroCalendarOps: deps.writeDeps.macroCalendarOps,
      crossAssetOps: deps.writeDeps.crossAssetOps,
      ...(deps.policyPath ? { policyPath: deps.policyPath } : {})
    })
}

function write(
  handle: (input: unknown, deps: WriteHandlerDeps, context: ToolCallContext) => Promise<unknown>
): HandlerFactory {
  return (deps) => (input, context) => handle(input, deps.writeDeps, context)
}
