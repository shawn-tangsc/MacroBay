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
export {
  computeEtfCumulativeFlow,
  etfFlowAnomalyPolicy,
  etfFlowPolicy,
  etfFlowSignalOutletPolicy,
  isEtfFlowSignalOutletOpen,
  latestCompleteWindow,
  type EtfCumulativeFlowWindow,
  type EtfFlowSignalOutlet,
  type EtfFlowSignalOutletSwitch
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
} from './contracts/capitalFlowNotificationSentences'
