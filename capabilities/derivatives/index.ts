/**
 * derivatives 能力（戌狗 · 合约赌坊）的公开入口。
 *
 * 迁移中：已搬入的文件从这里直接导出；能力包声明（`capability.manifest.ts`）也从这里转出，
 * 产品与平台只当数据读。运行时入口不含 `.tsx`/CSS；渲染层走 `./ui` 入口。
 */
export { parseBinanceFundingRatePayload } from './sources/binanceFuturesPositioningParser'
export { installDerivativesDataSourcePorts } from './dataSourcePorts'

/* 包内文案的两语码表与纯查表（主进程/服务侧也可读；渲染层还有 `useDerivativesText()`）。 */
export { derivativesText, derivativesTextKeys, resolveDerivativesText, formatDerivativesText, type DerivativesTextLanguage, type DerivativesTextTables } from './i18n/tables'

/* 合约域契约（纯类型、常量、纯函数）：产品与渲染层都只经这个入口取，不深引包内文件（G3）。
 * 目前是「搬迁中」的转发：产品 `contracts/<name>.ts` 是转发壳，C8 删旧时删壳。 */
export * from './contracts/footprintDensity'
export * from './contracts/longShortRatio'
export * from './contracts/liquidationMapReference'
export * from './contracts/cockpitRisk'

/* 合约拥挤度域（多空比 / 足迹 / 清算地图）：采集、读口与存储先随包搬入（G11-4 / W1）。 */
export * from './futures-crowding/futuresCrowdingRead'
export * from './futures-crowding/futuresCrowdingCollector'
export * from './futures-crowding/futuresCrowdingReader'
export {
  createFuturesCrowdingSnapshotQuery,
  queryFuturesCrowdingSnapshotAsync,
  type FuturesCrowdingSnapshotStore
} from './futures-crowding/futuresCrowdingSnapshotQuery'
export * from './futures-crowding/binanceLongShortRatio'
export * from './store/futuresCrowdingStore'
export * from './contracts/futuresCrowdingReadPath'
export * from './contracts/futuresCrowdingFacts'

/* 永续持仓与资金费率：open-interest / funding-rate 两域的采集、读口、存储与契约（W1）。 */
export {
  createBinanceOpenInterestClient,
  type KlineRow,
  type OpenInterestBarRow,
  type OpenInterestClient
} from './open-interest/binanceOpenInterestClient'
export { queryOpenInterestHistoryAsync } from './open-interest/openInterestHistoryQuery'
export {
  coldStartPages,
  createOpenInterestRefreshService,
  isColdStartWithinPageCap,
  openInterestCollectionPolicy,
  type OpenInterestRefreshDeps,
  type OpenInterestRefreshLog
} from './open-interest/openInterestRefreshService'
export { createBinanceFundingRateHistoryClient } from './funding-rate/binanceFundingRateHistoryClient'
export { queryFundingRateHistoryAsync } from './funding-rate/fundingRateHistoryQuery'
export {
  createFundingRateHistoryRefreshService,
  fundingRateCollectionWindowPolicy
} from './funding-rate/fundingRateHistoryRefreshService'
export * from './store/perpetualPositioningStore'
export {
  createFundingRateHistorySqliteStore,
  fundingRateHistoryStoragePolicy,
  type FundingRateHistoryAsset,
  type FundingRateHistoryReadResult,
  type FundingRateHistoryStore
} from './store/fundingRateHistoryStore'
export * from './contracts/openInterestHistory'
export * from './contracts/openInterestPositioning'
export * from './contracts/fundingRateHistoryContracts'
export * from './contracts/fundingSignFlip'
export * from './contracts/positioningStorageStandard'
export * from './contracts/cockpitDialScales'
export * from './contracts/sentimentBucketPort'
export * from './contracts/publicQueryMethods'
/* B10/B11（酉鸡新档）：驾驶舱读数进快照的契约、读口类型与投影。 */
export * from './contracts/cockpitFacts'
export type {
  DerivativesCockpitReadPorts,
  DerivativesCockpitAssetInput
} from './public-query/derivativesCockpitReadPorts'
export {
  projectDerivativesCockpitFacts,
  type DerivativesCockpitReadService,
  type DerivativesCockpitFactState,
  type DerivativesCockpitFactSummary
} from './analysis/derivativesCockpitProjection'
/* A5：持仓分析档位（题面/白名单/narrative 配置）随包；渲染层经 `browser.ts` 取同一份。 */
export { positioningNarrativeSectionLabels, positioningProfile } from './analysis/positioningProfile'
export { derivativesAnalysisHookContributions } from './analysis/hooks'
export {
  buildPositioningSnapshot,
  derivativesRuntimeConfigured,
  positioningSnapshotDomains,
  positioningSnapshotReadCapabilities,
  type DerivativesReadPorts,
  type DerivativesRuntimePorts
} from './analysis/positioningSnapshot'
export { configureDerivativesRuntime } from './entry/configureDerivativesRuntime'
export {
  buildPositioningPrompt,
  matchPositioningTrigger,
  positioningTriggerMatcher,
  POSITIONING_PROMPT_VERSION,
  POSITIONING_SKILL_VERSION
} from './analysis/positioningBase'
/* A5：持仓/费率两条信号 producer（纯规则拼装；产品旧 signals 路径为转发壳）。 */
export * from './analysis/openInterestSignals'
export * from './analysis/fundingSignFlipSignals'
export {
  openInterestNotificationSentences,
  renderOpenInterestSentence,
  type OpenInterestNotificationVariant,
  type OpenInterestSentenceInput
} from './i18n/openInterestNotificationSentences'
export {
  fundingSignFlipNotificationSentences,
  renderFundingSignFlipSentence,
  type FundingSignFlipNotificationVariant,
  type FundingSignFlipSentenceInput
} from './i18n/fundingSignFlipNotificationSentences'
/* B3：信号通知内容（notifier 与句子随能力；平台只做通用拼句/投递）。 */
export {
  openInterestSignalNotificationPolicy,
  selectSignalNotificationCandidates,
  buildOpenInterestSignalRequest,
  createOpenInterestSignalNotifier,
  createSignalledOpenInterestRefresh
} from './signals/openInterestSignalNotifier'
export {
  fundingSignalNotificationPolicy,
  selectFundingSignFlipNotificationCandidates,
  buildFundingSignFlipNotificationRequest,
  createFundingSignFlipNotifier,
  createSignalledFundingSignFlipRefresh
} from './signals/fundingSignFlipNotifier'
export { createOpenInterestSignalQuery } from './signals/openInterestSignalQuery'
export { createFundingSignFlipSignalQuery } from './signals/fundingSignFlipSignalQuery'
/* B1：按需读 helper handler（产品注册接线绑定 productId；包内不写产品名）。 */
export * from './ipc/cockpitQueryIpc'
export * from './ipc/futuresCrowdingQueryIpc'
export * from './ipc/fundingQueryIpc'
export { registerDerivativesQueryIpc } from './ipc/derivativesQueryIpc'
/* B1-derivatives-2：funding 域分析投影装配；产品传自己的读口服务对象实参。 */
export { projectFundingDomain } from './analysis/fundingDomainContext'
export type { FundingDomainQueryService } from './contracts/fundingDomainQueryService'
export {
  createDerivativesReadPorts,
  configureDerivativesReadPorts,
  derivativesReadPorts,
  derivativesReadPortsConfigured,
  type DerivativesReadPortInput
} from './public-query/derivativesReadPorts'
export * from './contracts/perpMarkPrice'
export { createBinanceMarkPriceClient, type BinanceMarkPriceClient } from './perp-mark-price/binanceMarkPriceClient'
export {
  createPerpMarkPriceReadPort,
  notWiredPerpMarkPriceReader,
  type PerpMarkPriceReadDeps,
  type PerpMarkPriceSourceState
} from './perp-mark-price/perpMarkPriceRead'

/* 合约驾驶舱的服务侧：采集、读数拼装与运行期（W1）。 */
export {
  createCockpitRuntime,
  type CockpitRuntime,
  type CockpitRuntimeInput
} from './cockpit/cockpitRuntime'
export { createCockpitExtrasQuery } from './cockpit/cockpitExtrasRuntime'
export type { CockpitExtraSegment, CockpitExtrasPayload } from './cockpit/cockpitExtrasRead'
export type { CockpitReadings, CockpitSegment } from './cockpit/readCockpitReadings'
export type { CockpitRemoteRequest } from './cockpit/cockpitRemote'

export {
  DERIVATIVES_DOG_AGENT_ID, derivativesAgentDeclarations, derivativesCapabilityManifest,
  type DerivativesAgentDeclaration, type DerivativesCapabilityManifest, type DerivativesSourceDeclaration
} from './capability.manifest'

export { derivativesAgentRoles } from './agents/roles'

export { derivativesActorDeclaration } from './contracts/workLogActorDeclaration'

export { ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE, analysisWorkLogContent, type AnalysisWorkLogInput, type AnalysisWorkLogReading, type AnalysisWorkLogContent } from './store/analysisWorkLogContent'

export {
  analysisWorkLogContentOfRun,
  derivativesWorkLogRunContentProvider
} from './store/analysisWorkLogContentOfRun'
export { buildPositioningWorkRecord } from './analysis/positioningWorkRecord'

export {
  fundingRateHistoryTool,
  handleGetFundingRateHistory,
  handleGetOpenInterestHistory,
  openInterestHistoryTool,
  setFundingRateHistoryToolReader,
  setOpenInterestHistoryToolReader
} from './tools/dashboardFactTools'
export {
  DERIVATIVES_NOTIFICATION_EVENT_IDS,
  DERIVATIVES_PRODUCT_ID,
  type DerivativesProductId
} from './contracts/derivativesIdentity'
