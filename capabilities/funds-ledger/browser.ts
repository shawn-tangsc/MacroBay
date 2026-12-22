/** ETF 行的陈旧窗口（96h，容忍一个长周末）：全仓唯一一处数字。产品 `marketPulsePolicy.etfStaleAfterMs`
 * 转出它，渲染层与装配都读这一颗；第二处写死就红了。 */
export const etfFlowStaleAfterMs = 96 * 60 * 60 * 1_000

/** CryptoETF 源身份与请求策略（纯数据）：渲染层可达的注册表链只从这里取，不碰运行时入口。 */
export { cryptoEtfSourcePolicy } from './sources/cryptoEtfSourcePolicy'
export * from './contracts/publicQueryMethods'

/**
 * funds-ledger 的**浏览器安全纯值入口**：渲染层与主进程都可用的纯数据/函数/类型，不引 node-only。
 *
 * 产品壳（`contracts/etfFlows.ts`、`contracts/stablecoinDailySeries.ts`）与渲染层只从这里取值；
 * 运行时入口 `index.ts` 只给主进程（域代码进包后会带 `node:fs` 存储）。
 */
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
} from './i18n/capitalFlowNotificationSentences'
export {
  etfFlowNotificationSentences,
  renderEtfFlowAnomalySentence,
  type EtfFlowAnomalySentenceInput,
  type EtfFlowNotificationVariant
} from './i18n/etfFlowNotificationSentences'
export { createEtfFlowAnomalySignalQuery } from './signals/etfFlowAnomalySignalQuery'
export {
  capitalConditionsDailyFlowPolicy,
  capitalConditionsSnapshotPolicy,
  etfPublicSnapshotPolicy,
  isCanonicalCapitalConditionsSnapshotTime,
  isCanonicalEtfPublicTime,
  isValidCapitalConditionsDailyFlows,
  isValidEtfPublicSnapshot,
  isVisibleEtfPublicSnapshot,
  isWithinCapitalConditionsSnapshotDtoBudget,
  isWithinEtfPublicSnapshotDtoBudget,
  toEtfPublicSnapshot
} from './contracts/capitalConditionsQueryContracts'
export {
  etfFlowAnomalySignalPolicy,
  etfFlowSettlePolicy,
  etfFlowFreshnessPolicy,
  settledEtfFlowRows,
  buildEtfFlowAnomalySignal,
  etfFlowAnomalyUnavailableSignals
} from './signals/etfFlowAnomalySignal'
export type { EtfFlowRows, EtfFlowAnomalySignalInput } from './signals/etfFlowAnomalySignal'

export * from './analysis/capitalQuietDay'
export * from './analysis/capitalQuestions'
export * from './analysis/capitalProfile'
export * from './analysis/capitalQuietProfile'
export * from './analysis/analysisVocabulary'
export { fundsLedgerProfileTexts } from './analysis/profileTexts'

/* 资金卡两语文案表（纯查表，无 React）：组件经 `ui/index.ts` 的 `useFundsLedgerText*` 取；
   产品侧测试/非渲染消费者只从这里取表，不许深引包内文件。 */
export {
  fundsLedgerCapitalConditionsText,
  fundsLedgerText,
  fundsLedgerTextKeys,
  resolveFundsLedgerText,
  type FundsLedgerCardText,
  type FundsLedgerTextLanguage
} from './i18n/tables'
export { capitalFlowNotificationCopy } from './i18n/capitalFlowNotificationCopy'
