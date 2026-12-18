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
} from './contracts/capitalFlowNotificationSentences'
