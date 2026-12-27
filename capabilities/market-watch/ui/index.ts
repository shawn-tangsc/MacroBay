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

/* 行情 K 线公开件：产品页面（如交易厅）复用图组件与挂载契约；均为能力层内部件，不含产品代码。 */
export {
  MarketKlineChart,
  type MarketKlineChartHandle,
  type MarketKlineChartProps
} from './kline/MarketKlineChart'
export { MarketKlinePanel, type MarketKlinePanelProps } from './kline/MarketKlinePanel'
export { KlineToolbar, type KlineToolbarProps } from './kline/KlineToolbar'
export {
  KlineIndicatorPicker,
  uniqueStandardIndicators,
  type KlineIndicatorPickerProps
} from './kline/KlineIndicatorPicker'
export { KlineDrawingPicker, type KlineDrawingPickerProps } from './kline/KlineDrawingPicker'
export {
  KlineIndicatorSettingsPanel,
  type KlineIndicatorSettingsPanelProps
} from './kline/KlineIndicatorSettingsPanel'
export {
  KlineFavoriteSettingsPanel,
  type KlineFavoriteSettingsPanelProps
} from './kline/KlineFavoriteSettingsPanel'
export {
  KlineDrawingSettingsPanel,
  type KlineDrawingSettingsPanelProps
} from './kline/KlineDrawingSettingsPanel'
export {
  useKlineSettings,
  useKlineDrawings,
  type KlineSettingsController,
  type KlineDrawingsController
} from './kline/useKlineSettings'
export {
  KLINE_SETTINGS_STORAGE_KEY,
  klineSettingsStorage,
  loadKlineStoredSettings,
  saveKlineStoredSettings,
  type KlineStoredSettings
} from './kline/klinePersistentState'
export type {
  KlineOverlayLineStyle,
  KlineOverlayMarker,
  KlineOverlayMarkerPosition,
  KlineOverlayMarkerShape,
  KlineOverlayPlanLines,
  KlineOverlayPriceLine,
  KlineOverlayPriceLineInput,
  KlineOverlays
} from './kline/klineOverlays'
export {
  KLINE_DEFAULT_INDICATORS,
  KLINE_DRAWING_GROUPS,
  KLINE_DRAWING_POINT_COUNTS,
  KLINE_DRAWING_TOOL_ORDER,
  KLINE_INDICATOR_CATEGORY_ORDER,
  KLINE_INDICATORS,
  KLINE_RIGHT_GAP_RATIO,
  KLINE_VISIBLE_BARS,
  chartBarsOf,
  followVisibleRange,
  formatKlinePrice,
  formatKlineTime,
  intervalMsOf,
  klineQueryInput,
  klineQueryWindow,
  klineStatusOf,
  missingBarsTotal,
  retentionDaysOf,
  visibleBarsForWidth,
  type KlineBarValues,
  type KlineChartBar,
  type KlineDrawingAnchor,
  type KlineDrawingKind,
  type KlineFormingBar,
  type KlineIndicatorId,
  type KlineIndicatorState,
  type KlineInterval,
  type KlineLanguage,
  type KlineQueryInput,
  type KlineQueryResult,
  type KlineSymbol,
  type KlineUserDrawing
} from './kline/klineModel'
export {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  KLINE_FAVORITE_MAX_LINES,
  KLINE_SOURCE_OPTIONS,
  type KlineFavoriteConfig,
  type KlineFavoriteConfigs,
  type KlineFavoriteLine,
  type KlineFavoriteSource,
  type KlineSettingField,
  type KlineSettingFieldType
} from './kline/klineIndicatorSettings'
export {
  KLINE_LIBRARY_INDICATOR_COUNT,
  libraryIndicatorEntry,
  type KlineLibraryComputation
} from './kline/klineLibraryIndicators'
export type {
  KlineIndicatorComputation,
  KlineIndicatorLine,
  KlineIndicatorPoint
} from './kline/klineIndicators'
export {
  MARKET_KLINE_INTERVALS,
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_IPC_METHODS,
  MARKET_KLINE_RETENTION_DAYS,
  MARKET_KLINE_SOURCE_ID,
  MARKET_KLINE_SYMBOLS,
  type KlineCoverage,
  type KlineDrawingsResult,
  type KlineGap,
  type KlineLastClosed,
  type KlineQuote,
  type MarketKlineInterval,
  type MarketKlineSymbol
} from '../kline/klineContracts'
