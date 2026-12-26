/**
 * sentiment 能力（寅虎 · 情绪交易所）的公开入口。
 *
 * 运行时入口只导 `.ts`（不含 `.tsx`/CSS，渲染层走 `./ui`）：
 * - G11-4 已搬入的 `alternative-fear-greed` 解析器从 `./sources/` 直接导出；
 * - 能力包声明（`capability.manifest.ts`）与 agent 声明同时转出，产品与平台只当数据读。
 * 设置界面在 `./settings/`，只经 `ui/index.ts` 转出，本入口不 import/export 它（G15″）。
 */
export { parseAlternativeFearGreedPayload } from './sources/alternativeFearGreedParser'
export { installSentimentDataSourcePorts } from './dataSourcePorts'

export * from './analysis/fearGreedTriggerPolicy'
export * from './analysis/fearGreedSignal'
export * from './analysis/fearGreedProfile'
export * from './analysis/fearGreedWork'
export * from './analysis/fearGreedWorkRecord'
export * from './analysis/fearGreedWorkLogContent'
export * from './analysis/fearGreedWorkLogContentOfRun'
export * from './analysis/hooks'
export * from './analysis/selfReview'
export {
  buildFearGreedSnapshot,
  configureSentimentRuntime,
  sentimentRuntimeConfigured,
  type SentimentReadPorts,
  type SentimentRuntimePorts
} from './analysis/fearGreedSnapshot'
export * from './public-query/fearGreedDailyPoints'
export * from './public-query/fearGreedSnapshotQuery'
export * from './public-query/btcDayCloseReader'
export * from './public-query/sentimentOptionsCardPolicy'
export * from './public-query/sentimentOptionsCardQuery'
export * from './public-query/sentimentFactProjection'
export {
  configureSentimentReadPorts,
  createSentimentReadPort,
  setConfiguredSentimentBtcDayCloseReader,
  setConfiguredSentimentDvolReader,
  setConfiguredSentimentDvolSeriesReader,
  setConfiguredSentimentOptionSkewReader,
  setConfiguredSentimentVixRecentReader,
  sentimentReadPorts,
  sentimentReadPortsConfigured,
  type SentimentReadPort,
  type SentimentReadPortInput
} from './public-query/sentimentReadPorts'
export type {
  DvolSeriesPoint, DvolSeriesQueryInput, DvolSeriesResult
} from './volatility/dvolReading'
export * from './ipc/sentimentOptionsCardSanitizer'
export {
  registerSentimentQueryIpc,
  type SentimentQueryIpcService
} from './ipc/sentimentQueryIpc'
export {
  wireOptionSkew, type OptionSkewWiring, type OptionSkewWiringDeps
} from './jobs/optionSkewWiring'
export {
  sentimentOnSourceEnabledChanged,
  sentimentOptionSkewProbe
} from './entry/optionSkewControl'
export {
  createOptionSkewRuntime, needsStartupCatchUp, type OptionSkewRunResult, type OptionSkewRuntime
} from './jobs/optionSkewRuntime'

export * from './contracts'
export * from './option-skew/optionSkewPolicy'
export { OPTION_SKEW_COLLECT_JOB_ID } from './option-skew/optionSkewJobId'
export * from './store/optionSkewPointStore'
export { createDeribitDvolClient } from './option-skew/deribitDvolClient'
export {
  createDeribitOptionsClient, type DeribitChainSnapshot, type DeribitCurrencyChain,
  type DeribitOptionsClient, type DeribitProbeResult, type OptionSkewFetch
} from './option-skew/deribitOptionsClient'
export { computeOptionSkew, type OptionSkewCalcResult, type OptionSkewLegs } from './option-skew/optionSkewCalculator'
export {
  buildOptionSkewChainFixture, OPTION_SKEW_FIXTURE_FORWARD, OPTION_SKEW_FIXTURE_NOW_MS,
  type OptionSkewChainFixture
} from './option-skew/optionSkewChainFixture'
export { createDvolPointStore, DVOL_RETENTION_DAYS, EMPTY_DVOL_STORE, type DvolPointStore, type DvolStorePoint, type DvolStoreState } from './store/deribitDvolStore'
export {
  SENTIMENT_TIGER_AGENT_ID, sentimentAgentDeclarations, sentimentCapabilityManifest,
  type SentimentAgentDeclaration, type SentimentCapabilityManifest,
  type SentimentSettingDeclaration, type SentimentSourceDeclaration
} from './capability.manifest'

export { sentimentAgentRoles } from './agents/roles'

export { sentimentActorDeclaration } from './contracts/workLogActorDeclaration'

export {
  fearGreedSnapshotTool,
  handleGetFearGreedSnapshot,
  handleGetSentimentOptionsCard,
  sentimentOptionsCardTool,
  setFearGreedSnapshotToolReader,
  setSentimentOptionsCardToolReader,
  setSentimentOptionsCardTimeZoneReader
} from './tools/dashboardFactTools'
export {
  handleQuerySentimentSeries,
  handleQuerySentimentSnapshot,
  querySentimentSeriesTool,
  querySentimentSnapshotTool,
  setSentimentQueryToolPort,
  type SentimentQueryToolPort
} from './tools/sentimentQueryTools'
export {
  sentimentQueryFiltersSchema,
  sentimentQueryOutputSchema,
  sentimentQueryScopeSchema,
  sentimentQueryTimeBoundInputSchema
} from './tools/sentimentQuerySchemas'
