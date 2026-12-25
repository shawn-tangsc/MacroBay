/**
 * market-watch 的**浏览器安全纯值入口**：渲染层与主进程都可用的纯契约与纯判据（不含 `node:*`、不含 store/采集器）。
 *
 * 产品侧旧路径（`contracts/…`、`cross-asset/…`、`macro-market/…`、`signals/…` 等的转发壳）只指向这里；
 * 运行时入口 `index.ts` 只给主进程/服务。只收传递闭包里没有 node / store 的模块；含 store 的
 * 读口与运行期不进本入口。
 */
export * from './analysis/analysisSchedulePolicy'
export * from './analysis/marketReactionEvidencePolicy'
export * from './analysis/marketStateSignificance'
export * from './contracts/crossAssetObservationContracts'
export * from './contracts/crossAssetSnapshotValidation'
export * from './contracts/dashboardFeedStatusContracts'
export * from './contracts/crossAssetReadingStoryCopy'
export * from './contracts/macroMarketSnapshotContracts'
export * from './contracts/marketDivergence'
export * from './contracts/publicQueryMethods'
export * from './cross-asset/crossAssetAnalysisWindows'
export * from './cross-asset/crossAssetAnalytics'
export * from './cross-asset/crossAssetCrossingDropLog'
export * from './cross-asset/crossAssetIndexSession'
export * from './cross-asset/crossAssetIndexSource'
export * from './cross-asset/crossAssetLegSession'
export * from './cross-asset/crossAssetMacroCurves'
export * from './cross-asset/crossAssetPolicy'
export * from './cross-asset/crossAssetSnapshotQuery'
export {
  crossAssetLegDirection, crossAssetReadingLegs, crossAssetReadingPolicy, crossAssetReadingScenarios,
  resolveCrossAssetReading, type CrossAssetReadingCorrelation, type CrossAssetReadingCorrelationInput,
  type CrossAssetReadingDirection, type CrossAssetReadingInput, type CrossAssetReadingLeg,
  type CrossAssetReadingLegValue, type CrossAssetReadingNoticeId, type CrossAssetReadingScenarioId,
  type CrossAssetReadingUndeterminedReason, type CrossAssetReadingWindow
} from './cross-asset/crossAssetReading'
export * from './cross-asset/crossAssetSourceConfiguration'
export * from './cross-asset/marketStateUnjudgedLog'
export * from './divergence/priceLegReading'
export * from './macro-market/dashboardFeedStatusQuery'
export * from './macro-market/goldLivePolicy'
export * from './macro-market/macroLegSessionCalendar'
export * from './macro-market/macroLegSessionRules'
export * from './macro-market/marketQuoteSeries'
export * from './macro-market/marketWatchIdentity'
export * from './contracts/analysisTriggerLine'
export * from './contracts/analysisTriggerRuleNames'
export * from './contracts/analysisTriggerSentenceCopy'
export * from './macro-market/realMarketApiResponseFixtures'
export * from './macro-market/sourceRefusalRegistry'
export * from './signals/marketStateRelativeStrength'
export * from './signals/marketStateSharpMove'

/* 第⑤层纯模块（渲染层可达：规则名等）。 */
export * from './signals/marketStateRuleNames'
export * from './signals/marketStateLegRecovery'
export * from './signals/marketStateRegimeConfirmation'
export * from './signals/marketStateRegimeClosedLegs'
export * from './store/marketStateStepNames'

/* A4 信号 producer 中渲染层可达的纯模块（`readingScenarioIds` 用在结论详情与触发说明）。 */
export * from './signals/marketStateReadingChange'
export { marketStateNotificationCopy } from './i18n/marketStateNotificationCopy'
export { sourceSymbolRefusedNotificationCopy } from './i18n/sourceSymbolRefusedNotificationCopy'
export * from './analysis/analysisVocabulary'
export * from './kline/klineContracts'
