/**
 * funds-ledger 能力（未羊 · 资金账房）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-4 搬入实际文件后改为直接导出。manifest 与 lead agent 见 `capability.manifest.ts`。
 */
export {
  FUNDS_LEDGER_GOAT_AGENT_ID, fundsLedgerAgentDeclarations, fundsLedgerCapabilityManifest,
  type FundsLedgerAgentDeclaration, type FundsLedgerCapabilityManifest
} from './capability.manifest'
export {
  cryptoEtfAssetMetadata,
  cryptoEtfAuthorizationHeader,
  cryptoEtfFlowFundsUrl,
  cryptoEtfSourcePolicy,
  type CryptoEtfAssetKey,
  type CryptoEtfAssetSymbol,
  type CryptoEtfResponseAsset
} from './sources/cryptoEtfSourcePolicy'
export { cryptoEtfRefreshSchedulePolicy } from './sources/cryptoEtfRefreshSchedule'
export { parseDefillamaTvlPayload } from './sources/defillamaParser'
export { installFundsLedgerDataSourcePorts } from './dataSourcePorts'
export {
  parseCryptoEtfFundsResponse,
  type CryptoEtfFundsAudit,
  type CryptoEtfFundsParseReason,
  type CryptoEtfFundsParseResult,
  type CryptoEtfSettledDay
} from './sources/cryptoEtfFundsParser'
export {
  computeEtfCumulativeFlow,
  etfFlowAnomalyPolicy,
  etfFlowPolicy,
  etfFlowSignalOutletPolicy,
  isEtfFlowSignalOutletOpen,
  latestCompleteWindow,
  type EtfCumulativeFlowWindow,
  type EtfFlowSignalOutlet,
  type EtfFlowSignalOutletSwitch,
  type EtfCapitalFlowUpdate
} from './contracts/etfFlows'
export {
  STABLECOIN_WINDOWS,
  netFlowForWindow,
  snapshotFromStablecoinSeries,
  summarizeStablecoinSeries,
  type StablecoinSeriesRow,
  type StablecoinSeriesSnapshot,
  type StablecoinSeriesSummary,
  type StablecoinWindowAmount,
  type StablecoinWindowDays
} from './contracts/stablecoinDailySeries'
export type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult,
  EtfProjection,
  EtfPublicAssetSnapshot,
  EtfPublicFlow,
  EtfPublicSnapshot,
  EtfPublicSourceId
} from './contracts/capitalConditionsQueryTypes'
export {
  capitalFlowNotificationSentences,
  netFlowDirection,
  readerDayKey,
  type CapitalFlowNotificationSentences,
  type CapitalFlowSentenceLanguage,
  type NetFlowDirection
} from './i18n/capitalFlowNotificationSentences'
export {
  etfFlowNotificationSentences,
  renderEtfFlowAnomalySentence,
  type EtfFlowAnomalySentenceInput,
  type EtfFlowNotificationVariant
} from './i18n/etfFlowNotificationSentences'
export { createEtfFlowAnomalySignalQuery } from './signals/etfFlowAnomalySignalQuery'
export {
  FUNDS_LEDGER_NOTIFICATION_EVENT_IDS,
  FUNDS_LEDGER_NOTIFICATION_PRODUCER_IDS,
  FUNDS_LEDGER_PRODUCT_ID,
  type FundsLedgerProductId
} from './contracts/fundsLedgerIdentity'
export {
  ETF_CAPITAL_FLOW_PRODUCER_ID,
  buildEtfCapitalFlowUpdateRequest,
  notifyEtfCapitalFlowUpdates,
  renderEtfCapitalFlowSentence,
  type CapitalFlowNoticeSubmit
} from './signals/capitalFlowUpdateNotifier'
export {
  STABLECOIN_CAPITAL_PRODUCER_ID,
  buildStablecoinCapitalUpdateRequest,
  notifyStablecoinCapitalUpdate,
  renderStablecoinCapitalUpdateSentence,
  type StablecoinCapitalUpdate
} from './capital-conditions/stablecoinCapitalUpdateNotifier'
export {
  ETF_SIGNAL_NOTIFICATION_PRODUCER_ID,
  buildEtfFlowAnomalySignalRequest,
  notifyEtfFlowAnomalySignals,
  type SignalNoticeSubmit
} from './signals/etfFlowAnomalyNotifier'
export { etfFlowAnomalyHandoff } from './signals/etfFlowAnomalyHandoff'

export {
  capitalConditionsTransportPolicy, createCapitalConditionsHttpClient,
  type CapitalConditionsPlatformFetch, type CapitalConditionsResponseHeaders, type CapitalConditionsHttpResult
} from './capital-conditions/capitalConditionsHttpClient'
export {
  createCapitalConditionsRefreshService,
  type CapitalConditionsRefreshResult
} from './capital-conditions/capitalConditionsRefreshService'
export {
  capitalConditionsSafeQueryPolicy, createCapitalConditionsSnapshotQueryService,
  type CapitalConditionsSnapshotQueryResult
} from './capital-conditions/capitalConditionsSnapshotQuery'
export { capitalConditionsSourcePolicy, createCapitalConditionsSourceIntegration } from './capital-conditions/capitalConditionsSourceIntegration'
export {
  capitalBasisPolicy, stablecoinCapitalCurrentStatePolicy, createCapitalConditionsCurrentStateStore, createInMemoryCapitalConditionsStateStorage, createCapitalConditionsStateJsonStorage,
  type CapitalBasis, type CapitalConditionsSnapshotState, type CapitalConditionsCurrentHealth, type CapitalConditionsCurrentState, type CapitalConditionsStateStorage, type CapitalConditionsCurrentStateStore
} from './capital-conditions/stablecoinCapitalCurrentStateStore'
export {
  coreStablecoinIdentityPolicy, coreStablecoinIdentityFields, parseStablecoinCapitalSnapshot, parseStablecoinTodayTotal, parseStablecoinDailyHistory,
  type StablecoinDailyFlow, type StablecoinCapitalSnapshot, type StablecoinCapitalParseResult
} from './capital-conditions/stablecoinCapitalParser'
export {
  settledSegmentDriftPolicy, settledSegmentDrift, settledSegmentDriftLogLine,
  type SettledDayRow, type SettledSegmentDriftPolicy, type SettledSegmentDrift
} from './capital-conditions/settledSegmentDrift'
export {
  etfCurrentStateRefreshAdmissionPolicy, createEtfCurrentStateRefreshService,
  type EtfSourceResolution
} from './etf/etfCurrentStateRefreshService'
export {
  etfCurrentStateWindowPolicy, buildEtfCurrentStateWindow, isValidEtfCurrentStateWindow, etfWindowSourceIdFor, etfWindowSource, etfWindowRevision,
  type EtfAsset, type EtfFlowSourceId, type EtfDailyFlow, type EtfCurrentStateWindow, type EtfCurrentStateWindowResult
} from './etf/etfCurrentStateWindow'
export {
  etfFlowHistoryParserPolicy, parseEtfFlowHistoryResponse, hasObservedEtfFlowHistoryShape,
  type EtfFlowHistoryRow, type EtfFlowHistoryParseResult
} from './etf/etfFlowHistoryParser'
export {
  mergeEtfAssetDays, tagEtfSourceRows, etfMergePrecedence, readMergedEtfRows,
  type EtfSourceRows, type EtfMergedWindow
} from './etf/etfSourceMerge'
export {
  createEtfCurrentStateStore, createInMemoryEtfCurrentStateStorage, createEtfCurrentStateSqliteStorage,
  type EtfCurrentStateStore
} from './store/etfCurrentStateStore'
export {
  etfFlowAnomalySignalPolicy, etfFlowSettlePolicy, etfFlowFreshnessPolicy, settledEtfFlowRows, buildEtfFlowAnomalySignal, etfFlowAnomalyUnavailableSignals,
  type EtfFlowRows, type EtfFlowAnomalySignalInput
} from './signals/etfFlowAnomalySignal'
export { capitalConditionsSnapshotPolicy, capitalConditionsDailyFlowPolicy, isValidCapitalConditionsDailyFlows, isWithinCapitalConditionsSnapshotDtoBudget, etfPublicSnapshotPolicy, isWithinEtfPublicSnapshotDtoBudget, isValidEtfPublicSnapshot, toEtfPublicSnapshot, isCanonicalEtfPublicTime, isVisibleEtfPublicSnapshot, isCanonicalCapitalConditionsSnapshotTime } from './contracts/capitalConditionsQueryContracts'

export { fundsLedgerAgentRoles } from './agents/roles'

export { fundsLedgerActorDeclaration } from './contracts/workLogActorDeclaration'

export * from './analysis/capitalQuietDay'
export * from './analysis/capitalWorkLogContent'
export * from './analysis/capitalWorkLogContentOfRun'
export * from './analysis/capitalQuestions'
export * from './analysis/capitalProfile'
export * from './analysis/capitalQuietProfile'
export * from './analysis/stablecoinTriggerPolicy'
export * from './analysis/capitalWorkGaps'
export * from './analysis/capitalWorkRecordWriter'
export { buildCapitalWorkRecord } from './analysis/capitalWorkRecord'
export * from './analysis/capitalStablecoinSignal'
export { fundsLedgerAnalysisHookContributions } from './analysis/hooks'
export {
  buildCapitalSnapshot,
  capitalSnapshotDomains,
  capitalSnapshotReadCapabilities,
  configureFundsLedgerRuntime,
  fundsLedgerRuntimeConfigured,
  type CapitalSnapshotReadPorts,
  type FundsLedgerRuntimePorts
} from './analysis/capitalSnapshot'
export {
  capitalWorkGapReasons,
  capitalWorkRecordPolicy,
  createCapitalWorkRecordStore,
  type CapitalWorkGap,
  type CapitalWorkGapReason,
  type CapitalWorkLeg,
  type CapitalWorkRecord
} from './store/capitalWorkRecordStore'

export {
  capitalConditionsTool,
  handleGetCapitalConditionsSnapshot,
  setCapitalConditionsToolReader
} from './tools/dashboardFactTools'
export {
  analysisEtfCumulativeWindows,
  analysisRowsPerAsset,
  projectCapital
} from './public-query/capitalFactProjection'
export {
  configureFundsLedgerReadPorts,
  createCapitalConditionsReadPort,
  fundsLedgerReadPorts,
  fundsLedgerReadPortsConfigured,
  type CapitalConditionsQueryLike,
  type CapitalConditionsReadPort,
  type CapitalConditionsReadPortInput
} from './public-query/capitalConditionsReadPorts'
export {
  readStablecoinRefreshState,
  stablecoinRefreshLogMessage
} from './capital-conditions/stablecoinRefreshLog'
export { capitalFlowNotificationCopy } from './i18n/capitalFlowNotificationCopy'
export {
  registerCapitalConditionsQueryIpc,
  type CapitalConditionsIpcDiagnostic,
  type CapitalConditionsIpcQueryService
} from './ipc/capitalConditionsQueryIpc'

export {
  createCryptoEtfFlowClient,
  type CryptoEtfAssetReading,
  type CryptoEtfBodyResult,
  type CryptoEtfConnectionTest,
  type CryptoEtfFlowClientDeps,
  type CryptoEtfFlowFailureCode,
  type CryptoEtfFlowWindow
} from './etf/cryptoEtfFlowClient'
export { probeCryptoEtfConnection } from './etf/cryptoEtfConnectionProbe'
export {
  createZeroXRouterEtfFlowHistoryClient,
  type ZeroXRouterEtfFlowHistoryDiagnostic,
  type ZeroXRouterEtfFlowHistoryWindow
} from './etf/zeroXRouterEtfFlowHistoryClient'
