/**
 * market-watch 能力（子鼠 · 行情观察台）的公开入口。
 *
 * 主进程/服务的唯一运行时入口：只导出服务与契约（不导出 `.tsx`/CSS；渲染层走 `./ui` 与 `./browser`）。
 * 声明与角色数据也经这里转出，产品与平台只当数据读。
 *
 * 第④层起：两支行情 parser 与本包读口/运行期已直出；判读规则（市场结构指标分类、影响规则）
 * 按 §3.4.3 归 `capabilities/intelligence/judgement/`，本包不转出、不拥有。
 */
export { marketWatchCapabilityManifest, type MarketWatchCapabilityManifest } from './capability.manifest'
export {
  MARKET_WATCH_RAT_AGENT_ID,
  marketWatchAgentDeclarations,
  type MarketWatchAgentDeclaration
} from './agents/roles'

export { parseBinanceSpotMarketPayload } from './sources/binanceSpotMarketParser'
export { installMarketWatchDataSourcePorts } from './dataSourcePorts'
export {
  normalizeCoingeckoUpdatedAt,
  parseCoingeckoGlobalPayload
} from './sources/coingeckoMarketParser'
export * from './macro-market/marketQuoteSeries'
export * from './macro-market/macroMarketStore'
export * from './macro-market/twelveDataConnectionProbe'

/* 第④层（取数/parser/对外读口）：行情半读口与运行期、cross-asset 读口与运行期、
 * market-candles 服务、divergence 查询，以及与读口同批搬入的信号/调度闭包。 */
export * from './macro-market/dashboardFeedStatusQuery'
export * from './macro-market/dollarIndexSeries'
export { missingDollarIndexTerms, synthesizeDollarIndex } from './macro-market/dollarIndexSynthesis'
export * from './macro-market/goldLivePolicy'
export * from './macro-market/goldLiveRuntime'
export * from './macro-market/goldLiveStream'
export * from './macro-market/goldLiveTestKit'
export * from './macro-market/binanceXauPolicy'
export * from './macro-market/binanceXauKlines'
export * from './macro-market/binanceXauTransport'
export * from './macro-market/binanceXauCollector'
export * from './macro-market/binanceXauJob'
export * from './macro-market/binanceXauRuntime'
export * from './macro-market/binanceXauStream'
export * from './macro-market/binanceXauLive'
export * from './macro-market/macroLegSessionCalendar'
export * from './macro-market/macroLegSessionRules'
export * from './macro-market/macroMarketCollector'
export * from './macro-market/macroMarketJob'
export * from './macro-market/macroMarketLive'
export * from './macro-market/macroMarketPolicy'
export * from './macro-market/macroMarketRequestPlan'
export * from './macro-market/macroMarketReturns'
export * from './macro-market/macroMarketRuntime'
export * from './macro-market/macroMarketSnapshotQuery'
export { MARKET_WATCH_PRODUCT_ID, MARKET_WATCH_NOTIFICATION_EVENT_IDS } from './macro-market/marketWatchIdentity'
export { triggerLineOf, type TriggerLineBasis } from './contracts/analysisTriggerLine'
export { triggerRuleNames, type TriggerRuleNames } from './contracts/analysisTriggerRuleNames'
export { triggerSentenceCopy, type TriggerSentenceCopy } from './contracts/analysisTriggerSentenceCopy'
export * from './macro-market/realMarketApiCollector'
export * from './macro-market/realMarketApiDxyJob'
export * from './macro-market/realMarketApiDxyRuntime'
export * from './macro-market/realMarketApiPolicy'
export * from './macro-market/realMarketApiRequestPlan'
export * from './macro-market/realMarketApiResponseFixtures'
export * from './macro-market/realMarketApiTimeSeries'
export * from './macro-market/realMarketApiTransport'
export * from './macro-market/sourceRefusalNotifier'
export * from './macro-market/sourceRefusalRegistry'
export * from './macro-market/twelveDataTimeSeries'
export { CrossAssetClientError, createBinanceCrossAssetClient, type ClosedBar, type StoredSymbol } from './cross-asset/binanceCrossAssetClient'
export * from './cross-asset/binanceCrossAssetStream'
export * from './cross-asset/closesAtUtcDay'
export * from './cross-asset/utcDayCloseSigma'
export * from './cross-asset/indexPriceSeries'
export * from './cross-asset/crossAssetAnalysisWindows'
export * from './cross-asset/crossAssetAnalytics'
export * from './cross-asset/crossAssetBackfill'
export * from './cross-asset/crossAssetCrossingDropLog'
export * from './cross-asset/crossAssetIndexFeed'
export * from './cross-asset/crossAssetIndexJob'
export * from './cross-asset/crossAssetIndexRuntime'
export * from './cross-asset/crossAssetIndexSession'
export * from './cross-asset/crossAssetIndexSource'
export * from './cross-asset/crossAssetInterfaceTest'
export * from './cross-asset/crossAssetLeaseStore'
export * from './cross-asset/crossAssetLegSession'
export * from './cross-asset/crossAssetMacroCurves'
export * from './cross-asset/crossAssetPolicy'
export * from './cross-asset/crossAssetReading'
export * from './cross-asset/crossAssetRuntime'
export * from './cross-asset/crossAssetSnapshotQuery'
export * from './cross-asset/crossAssetSourceConfiguration'
export * from './cross-asset/crossAssetStore'
export * from './cross-asset/marketStateUnjudgedLog'
export * from './market-candles/marketCandlesProviderPolicy'
export * from './market-candles/marketCandlesRateLimiter'
export * from './market-candles/marketCandlesStore'
export * from './market-candles/priceCandlesAccess'
export * from './market-candles/priceCandlesService'
export * from './market-candles/twelveDataCandlesClient'
export * from './market-candles/twelveDataQuoteClient'
export * from './market-candles/usEquityQuote'
export * from './market-candles/usEquitySession'
export * from './market-candles/usEquityUniverse'
export * from './market-candles/usEquityPriceReading'
export * from './market-candles/cryptoSpotPriceReading'
export * from './market-candles/cryptoSpotSeriesReading'
export * from './market-candles/priceBasisSeries'
export * from './market-candles/marketCandlesRetentionJob'
export * from './kline/klineContracts'
export * from './kline/klineQuery'
export * from './kline/klineBinanceClient'
export * from './kline/klineCollector'
export * from './kline/klineDrawingsStore'
export * from './kline/klineJobs'
export * from './kline/klineRuntime'
export * from './divergence/marketDivergenceQuery'
export * from './divergence/priceLegReading'
export * from './signals/marketStateRelativeStrength'
export * from './signals/marketStateSharpMove'
export * from './signals/marketStateOutsideState'
export * from './analysis/analysisSchedulePolicy'
export * from './analysis/marketReactionEvidencePolicy'

/* 第⑤层（触发/jobs/记录）：市场状态的规则名/腿恢复/换档确认/收盘腿、记录存储与周档作业。 */
export * from './signals/marketStateRuleNames'
export * from './signals/marketStateLegRecovery'
export * from './signals/marketStateRegimeConfirmation'
export * from './signals/marketStateRegimeClosedLegs'
export * from './store/marketStateLegStatusStore'
export * from './store/marketStateRegimeEventStore'
export * from './store/marketStateDetailFacts'
export * from './store/marketStateStepNames'
export * from './store/marketStateWorkLogContentOfRun'
export * from './store/marketStateRuleWorkLogContent'
export * from './jobs/marketStateWeeklyRegimeJob'
export * from './jobs/marketStateWeeklyRegimeRuntime'

/* A4（分析归能力包）：子鼠两档题面与 profile、背离一致性、预测核验服务、周档到期与预测。
 * 均可纯函数执行，不依赖产品编排；渲染侧同一份经 `browser.ts` 转出。 */
export * from './analysis/analysisDivergenceConsistency'
export * from './analysis/analysisSessionMarketStateQuestions'
export * from './analysis/analysisSessionMarketStateWeeklyQuestions'
export * from './analysis/analysisSessionProfiles.marketState'
export * from './analysis/analysisSessionProfiles.marketStateWeekly'
export * from './analysis/marketStateWorkRecord'
export {
  buildMarketStateSnapshot,
  configureMarketWatchRuntime,
  marketStateSnapshotDomains,
  marketStateSnapshotReadCapabilities,
  marketWatchRuntimeConfigured,
  type MarketStatePlatformPorts,
  type MarketStateReadPorts,
  type EventWatchCalendarReadPort
} from './analysis/marketStateSnapshot'
export * from './analysis/marketStateSignificance'
export * from './analysis/marketStateTriggerKeys'
export * from './analysis/weeklyRegimeDueAt'
export * from './analysis/marketStateWeeklyRegimeTrigger'
export * from './analysis/weeklyRegimeCatchUp'
export * from './analysis/marketStateTriggerLeg'
export { marketWatchAnalysisHookContributions } from './analysis/hooks'

/* A4 信号 producer（市场状态）：急动/区间突破/读数翻面/读取口与挂载。 */
export * from './signals/marketStateSignals'
export * from './signals/marketStateRangeBreak'
export * from './signals/marketStateRangeBreakReader'
export * from './signals/marketStateReadingChange'
export * from './signals/marketStateTickReading'
export * from './signals/attachMarketStateRangeBreak'
export * from './signals/attachMarketStateReadingChange'
export * from './signals/attachMarketStateSignals'
export * from './signals/marketStateNotifiers'
export * from './signals/marketStateRegimeNotification'
export * from './signals/marketStateNotificationWiring'
export * from './signals/marketStateNotificationPhase'

export { marketWatchAgentRoles } from './agents/roles'

export { marketWatchActorDeclaration } from './contracts/workLogActorDeclaration'

export * from './store/workLogFacts'

export {
  handleGetMacroMarketSnapshot,
  macroMarketSnapshotTool,
  setMacroMarketSnapshotToolReader
} from './tools/macroMarketSnapshotTool'
export {
  handleGetPriceCandles,
  priceCandlesTool,
  setPriceCandlesToolAccess,
  getBoundPriceCandlesAccess
} from './tools/priceCandlesTool'
export { handleGetMarketQuote, marketQuoteTool } from './tools/marketQuoteTool'
export { queryUsEquityQuote } from './public-query/marketWatchReadPorts'
export {
  configureInstrumentPriceReads,
  readCryptoSpotLivePrice,
  readCryptoSpotPriceAt,
  readUsEquityLivePrice,
  readUsEquityPriceAt,
  type InstrumentPriceLegs
} from './public-query/instrumentPriceReads'
export {
  dashboardFeedStatusTool,
  handleGetDashboardFeedStatus,
  setDashboardFeedStatusToolReader
} from './tools/dashboardFeedStatusTool'
export {
  handleGetMarketDivergence,
  marketDivergenceTool,
  setMarketDivergenceToolReader
} from './tools/marketDivergenceTool'
export {
  crossAssetSnapshotTool,
  handleGetCrossAssetSnapshot,
  setCrossAssetSnapshotToolPort,
  type CrossAssetSnapshotToolPort
} from './tools/crossAssetSnapshotTool'
export {
  handleGetMarketAnalysisContext,
  marketAnalysisContextTool,
  setMarketAnalysisContextToolReader,
  withoutSourceUrlsForModel
} from './tools/marketAnalysisContextTool'
export {
  handleConfigureCrossAssetInterface,
  type CrossAssetWriteHandlerDeps
} from './tools/crossAssetWriteHandlers'
export {
  configureCrossAssetInterfaceActionRules,
  configureCrossAssetInterfaceInputSchema,
  configureCrossAssetInterfaceOutputSchema,
  configureCrossAssetInterfaceTool
} from './tools/crossAssetWriteTool'
export {
  handleConfigureCrossAssetInterfaceTool,
  handleGetCrossAssetSnapshotTool,
  handleGetMarketAnalysisContextTool,
  setConfigureCrossAssetWriteToolDeps
} from './tools/marketWatchToolHandlers'

/* A4 public-query 域读口：跨资产快照诊断、域 caveat、事实投影与失败原因。 */
export * from './public-query/crossAssetDiagnostics'
export * from './public-query/crossAssetDomainCaveats'
export * from './public-query/crossAssetFactProjection'
export * from './public-query/crossAssetFailureReason'
export * from './public-query/marketWatchReadPorts'
export * from './public-query/marketWatchSourceAccess'
export * from './public-query/divergenceFactProjection'
export * from './public-query/marketWatchRetentionPorts'
export * from './public-query/divergenceReadPortQuery'
export {
  marketWatchCrossAssetOps,
  marketWatchMacroMarket,
  readMarketWatchBtcDayClose,
  type MarketWatchCrossAssetOps,
  type MarketWatchMacroMarketAccess
} from './public-query/marketWatchRuntimeAccess'

export {
  isSafeRealMarketApiKey,
  probeRealMarketApiConnection,
  realMarketApiConnectionProbePolicy,
  realMarketApiProbeOutcome,
  realMarketApiProbeUrl,
  type RealMarketApiProbeDeps
} from './macro-market/realMarketApiConnectionProbe'

export { sourceOwnedJobDefinitions, sourceOwnedJobSourceId, syncSourceOwnedJobSchedules, type SourceOwnedJobDefinition } from './jobs/sourceOwnedJobSchedules'

export * from './ipc/registerCrossAssetIpc'
export * from './ipc/macroMarketIpc'
export * from './ipc/marketWatchIpcRuntime'
export * from './contracts/marketWatchIpcMethods'
export * from './contracts/priceBasisSeriesContracts'
export * from './contracts/indexPriceSeriesContracts'
export * from './contracts/coingeckoGlobalSeriesContracts'
export * from './public-query/priceBasisReads'
export * from './public-query/macroMarketSeriesReads'
export * from './public-query/indexPriceSeriesReads'
export * from './public-query/coingeckoGlobalSeriesReads'

export { registerTraceabilityOwners } from './analysis/traceabilityOwners'

export {
  wireCrossAssetFromRuntimePorts,
  type CrossAssetCapabilityPorts
} from './cross-asset/crossAssetWiring'

export * from './store/coingeckoGlobalSeriesStore'
export * from './store/coingeckoGlobalSeriesSink'
