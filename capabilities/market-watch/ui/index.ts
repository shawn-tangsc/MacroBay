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
