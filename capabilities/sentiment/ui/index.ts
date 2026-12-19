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
