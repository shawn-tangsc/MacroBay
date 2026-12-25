/**
 * market-watch 的渲染层公开入口（`@capabilities/market-watch/ui`）。
 *
 * 只做转出，不写组件、不做注册。设置面（`settings/`）经这里公开，设置中心按 manifest.settings
 * 的 `component` 懒加载（文件名即导出名）。
 *
 * 第⑥层（首批）：跨资产图表的纯展示件与纯计算模块（不含 productText / 产品 IPC）。
 */
export * from './CrossAssetEventLabelBand'
export * from './CrossAssetReturnChart'
export { crossingMarksOf, crossingHintParams, latestCrossingSentence, crossingHintRows } from './crossAssetChartCrossings'
export { crossAssetChartLines, isCryptoLine, pointsOfLine, chartLinesHiddenBy, linesWithoutComparableData, type LineId } from './crossAssetChartLines'
export * from './crossAssetChartSize'
export * from './crossAssetChartTheme'
export * from './crossAssetChartWindow'
export * from './crossAssetEventFamilies'
export * from './crossAssetEventLabelLayout'
export * from './crossAssetEventLines'
export * from './crossAssetFormat'
export * from './crossAssetFreshness'
export * from './crossAssetMarketEventLines'
export * from './crossAssetReturnChartOptions'
export * from './crossAssetRowSource'
export * from './crossAssetStatusHint'
export * from './crossAssetStatusLightTone'
export * from './crossAssetStatusRegistry'
export * from './crossAssetTextKeys'
export * from './crossAssetWindowReturns'
export * from './crossAssetWindowStaleness'
export * from './useChartVisibilityPause'
export * from './useCrossAssetEventLines'
export * from './useNearViewport'
export type { CrossAssetObservationClient, CrossAssetObservationQueryResult, MacroMarketSnapshotClient, MacroRatesSnapshotClient } from './readingClients'
export * from './CrossAssetObservationPanel'
export * from './CrossAssetReadingLine'
export * from './CrossAssetLiveBadge'
export * from './CrossAssetStatusHeading'
export * from './CrossAssetQuoteLegStatus'
export * from './crossAssetStatusRows'
export * from './CrossAssetConnectionTest'
export * from './crossAssetObservationStore'
export * from './useCrossAssetObservation'
export * from './useMacroMarketSnapshot'
export * from './useMacroRatesSnapshot'
export * from './DivergencePanel'
export * from './divergenceText'
export * from './DashboardCellState'
export * from './dashboardReadTrace'
export * from './divergenceView'
export { QuotesSourceSettings, type QuotesSourceSettingsProps } from '../settings/QuotesSourceSettings'
/* 两语码表与解析 hook：产品挂载处与包内面板共用这一份，产品表不再保留副本。 */
export * from '../i18n'

/* 桌面残留清单 6 个 market-watch 域 UI：背离模型/hook、市场状态详情块与其百分数口径。 */
export { formatLeg, projectDashboardDivergence } from './dashboardDivergenceModel'
export * from './useDashboardDivergence'
export {
  levelText as marketStateDetailLevelText,
  percentInText,
  percentShort,
  percentSigned
} from './marketStateDetailPercent'
export * from './zodiacHallDetailMarketState'
export * from './crossAssetTraceability'
export * from './read/crossAssetObservationClient'
export * from './read/dashboardFeedStatusClient'
export * from './read/macroMarketSnapshotClient'
export * from './read/marketDivergenceClient'
export * from './useDashboardFeedStatus'
export * from './registerMarketStateHallDetail'
export * from './agentAvatar'
export * from './kline/MarketKlinePage'
