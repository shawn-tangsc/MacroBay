/**
 * sentiment 的**渲染层入口**（`@capabilities/sentiment/ui`）。
 *
 * 只给渲染层：主进程 import 会被 `electron.vite.config.ts` 的守卫拦截。
 * 设置组件在包内 `settings/`，由这里按文件名转出（manifest `settings[].component` 的文件名即导出名）；
 * 跨根引用只走这个入口，不深引 `settings/` 或 `contracts/`（G3）。
 */
export { FearGreedSourcesSettings, type FearGreedSettingsPaneState, type FearGreedSourcesSettingsProps } from '../settings/FearGreedSourcesSettings'
export type { FearGreedSettingsPort } from '../settings/fearGreedSettingsClient'
export { FEAR_GREED_CELLS, FEAR_GREED_MODULE_ID, type FearGreedCell } from '../settings/fearGreedSettingsModel'

export { intelligenceFearGreedClient, type IntelligenceFearGreedClient } from './read/intelligenceFearGreedClient'
export { intelligenceSentimentOptionsCardClient, type IntelligenceSentimentOptionsCardClient } from './read/intelligenceSentimentOptionsCardClient'
export { useDashboardSentimentOptionsCard, type DashboardSentimentOptionsState } from './read/useDashboardSentimentOptionsCard'
export { FearGreedGaugePresentationPolicy, dashboardFearGreedPresentationPolicy, projectDashboardFearGreedSnapshot, type DashboardFearGreedState } from './read/dashboardFearGreedModel'

export { SentimentOptionsCard } from './market-sentiment/SentimentOptionsCard'
export { SentimentGauge } from './market-sentiment/SentimentGauge'
export { FearGreedDial } from './market-sentiment/FearGreedDial'
export { defensivePremiumCardText, type DefensivePremiumCardText } from './market-sentiment/defensivePremiumCardText'
export { CHART_MODULES, CHART_HEIGHT, FearGreedChart, SkewChart, ChartPlaceholder } from './market-sentiment/DefensivePremiumCharts'
export { fearGreedDialGeometry, fearGreedDialScale } from './market-sentiment/fearGreedDialScale'
export { CHART_PALETTE_FIXTURE } from './market-sentiment/defensivePremiumChartPalette.fixture'
export { CHART_FONTS_FALLBACK, CHART_MIN_POINTS, CHART_SYMBOL_MAX_POINTS, fearGreedChartOption, skewChartOption, readChartFonts, readChartPalette, type ChartFonts, type ChartPalette, type ChartTheme, type ChartOption } from './market-sentiment/defensivePremiumChartOptions'
export { buildVolatilityOverlay, VOLATILITY_AXIS_STEP, type VolatilityLegend, type VolatilityOverlay } from './market-sentiment/defensivePremiumVolatility'
export { registerFearGreedDetail } from './market-sentiment/zodiacDetail/registerFearGreedDetail'
export type { SourceCellOff } from './market-sentiment/sourceCellOff'
export { SENTIMENT_AGENT_AVATAR_URL, sentimentAgentAvatarUrls } from './agentAvatar'
