/**
 * macro-research 能力（辰龙 · 宏观研究所）的公开入口。
 *
 * 主进程/服务的唯一运行时入口：只导出服务与契约（不导出 `.tsx`/CSS；渲染层走 `./ui` 与 `./browser`）。
 * 声明与角色数据也经这里转出，产品与平台只当数据读。
 *
 * 迁移中（W3 第①+④层）：契约已在 `./contracts`，G11-3 的四个宏观 parser、取数目标、适配配置与
 * 源健康已搬入包内直出；宏观序列半、policy-path 与判读层按后续批次搬入。
 */
export { macroResearchCapabilityManifest, type MacroResearchCapabilityManifest } from './capability.manifest'
export {
  MACRO_RESEARCH_DRAGON_AGENT_ID,
  macroResearchAgentDeclarations,
  type MacroResearchAgentDeclaration
} from './agents/roles'

export { parseBeaEconomicSeriesPayload } from './adapters/metricParsers/beaEconomicSeriesParser'
export { installMacroResearchDataSourcePorts } from './dataSourcePorts'
export { parseBlsEconomicSeriesPayload } from './adapters/metricParsers/blsEconomicSeriesParser'
export {
  parseFredRatesLiquidityPayload,
  readFredObservations
} from './adapters/metricParsers/fredRatesLiquidityParser'
export {
  parseTreasuryFiscalDataPayload,
  readTreasuryTgaCloses
} from './adapters/metricParsers/treasuryFiscalDataParser'
export {
  resolveMacroMetricFetchTargets,
  resolveMacroProbeTarget
} from './adapters/resolveMacroMetricFetchTargets'
export {
  isMacroRequestMode,
  isMacroSourceAdapterConfig,
  macroDefaultFreshnessWindowMs,
  type MacroComparisonBasis,
  type MacroMetricKind,
  type MacroRequestMode,
  type MacroSeriesDefinition,
  type MacroSourceAdapterConfig,
  type MacroTreasuryEndpointDefinition
} from './schema/macroMetricAdapterConfig'
export {
  DEFAULT_SOURCE_FRESHNESS_MS,
  isSourceStaleAsOf,
  readMacroReleaseCadence,
  resolveMacroFreshnessWindowMs
} from './application/macroSourceHealth'
export { buildSourceCoverageWithMacroFreshness } from './application/macroAwareSourceCoverage'
export {
  decideSourceIssueWithMacroFreshness,
  decideSourceIssuesWithMacroFreshness
} from './application/macroAwareSourceIssue'
export * from './policy-path/policyPathFactStore'
export * from './policy-path/policyPathObservationStore'
export * from './policy-path/policyPathMarketLinkStore'
export * from './policy-path/policyPathMarketSource'
export * from './policy-path/policyPathSepParser'
export * from './policy-path/readPublishedTargetRange'
export * from './macro-market/macroMarketSeries'
export * from './analysis/ustRatesTriggerPolicy'
export * from './analysis/triggerSkipReasons'
export * from './analysis/macroEvidenceRef'
export * from './application/coreIndicatorSourcePreferenceKey'
export * from './application/coreIndicatorSourcePrefsStore'
export { parseCoreIndicatorSourcePrefWrite, registerCoreIndicatorSourcePrefsIpc } from './ipc/registerCoreIndicatorSourcePrefsIpc'
export { configureMacroResearchIpc, type MacroResearchIpcPorts } from './ipc/configureMacroResearchIpc'
export { wireMacroIndicatorReadings } from './application/macroIndicatorReadings'
export * from './contracts/metricCatalog'
export * from './policy-path/polymarketConsensusPolicy'
export * from './macro-market/treasuryTgaHistory'
export * from './macro-market/macroMarketMetricWindowSink'
export * from './macro-rates/fredRatesHistory'
export * from './macro-rates/macroRatesSnapshotQuery'
export * from './macro-rates/macroSeriesReadingsQuery'
export * from './policy-path/policyPathQueryService'
export { createPolicyPathContextRead } from './policy-path/policyPathContextRead'
export * from './policy-path/policyPathRuntime'
export {
  registerPolicyPathIpc,
  policyPathIpcPolicy,
  POLICY_PATH_IPC_METHODS
} from './ipc/registerPolicyPathIpc'
export { registerMacroRatesIpc, type MacroRatesSnapshotIpcQuery } from './ipc/registerMacroRatesIpc'
export {
  registerMacroMarketIpc,
  registerDashboardFeedStatusIpc,
  dailyClosesOnly,
  type MacroMarketSnapshotIpcQuery
} from './ipc/registerMacroMarketIpc'
export * from './signals/ustRatesSignal'
export * from './signals/attachModuleSignals'
export * from './analysis/providerReleaseSurprisePolicy'

export { macroResearchAgentRoles } from './agents/roles'
export { DAILY_MACRO_ANALYSIS_JOB } from './contracts/jobIds'

export { macroResearchActorDeclaration } from './contracts/workLogActorDeclaration'

export * from './contracts/macroRatesFactMetrics'
export * from './contracts/analysisTrigger'
export * from './contracts/analysisPolicyPathMetrics'
export * from './store/dragonWorkLogContent'
export { buildDragonWorkRecord } from './analysis/dragonWorkRecord'
export * from './analysis/dragonWork'
export * from './analysis/dragonHallEntry'
export * from './analysis/impactDisclosurePolicy'
export * from './analysis/previousSignificanceBaseline'
export * from './analysis/manualRatesBrief'
export * from './analysis/ustRatesProfile'
export { macroResearchAnalysisHookContributions } from './analysis/hooks'
export {
  buildMacroResearchSnapshot,
  configureMacroResearchRuntime,
  configureMacroResearchAnalysisPorts,
  type MacroResearchPlatformPorts,
  macroResearchRuntimeConfigured,
  type MacroResearchReadPorts,
  type MacroResearchRuntimePorts
} from './analysis/macroSnapshot'

export * from './analysis/metricDeviationContract'
export * from './analysis/metricDeviationPrompt'
export * from './analysis/metricDeviationService'
export {
  metricDeviationAnalysisKey,
  createMetricDeviationAnalysisStore,
  createInMemoryMetricDeviationAnalysisStorage,
  type MetricDeviationAnalysisRow,
  type MetricDeviationAnalysisKeyInput,
  type MetricDeviationAnalysisStorage,
  type MetricDeviationAnalysisStore
} from './analysis/metricDeviationStore'

export {
  handleGetMacroRatesSnapshot,
  macroRatesSnapshotTool,
  setMacroRatesSnapshotToolReader
} from './tools/macroRatesSnapshotTool'
export {
  handleGetPolicyPath,
  policyPathTool,
  setPolicyPathToolReader
} from './tools/policyPathTool'

export {
  fredRatesConnectionProbePolicy,
  fredRatesProbeOutcome,
  fredRatesProbeUrl,
  isSafeFredRatesApiKey,
  probeFredRatesConnection,
  type FredRatesProbeDeps
} from './application/fredRatesConnectionProbe'

export * from './public-query/policyPathFactProjection'
export * from './public-query/macroMarketFactProjection'
export * from './public-query/macroRatesFactProjection'
export * from './public-query/macroRouteQuery'
export * from './public-query/macroFactBudget'
export * from './public-query/macroReadPort'
export * from './public-query/macroResearchReadPorts'
export * from './jobs/manualDailyMacro'
export * from './jobs/manualMacroRead'
