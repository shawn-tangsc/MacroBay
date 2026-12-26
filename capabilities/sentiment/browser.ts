/**
 * sentiment 能力包的**浏览器安全纯值入口**：渲染层可达的产品契约/常量只从这里取，
 * 不碰运行时入口 `index.ts`（之后的存储/jobs 会把它带成 node-only）。
 *
 * G15 守卫会检查传递依赖里不出现 `node:*`、react/antd，也不许 import 自己的 `index.ts`。
 */
export * from './contracts/fearGreedQueryContracts'
export * from './contracts/sentimentOptionsContracts'
export * from './contracts/sentimentVolatilityWindow'
export * from './contracts/fearGreedWorkRecord'
export * from './contracts/publicQueryMethods'
export * from './contracts/dvolContracts'
export * from './contracts/fearGreedLabels'

/**
 * 恐惧贪婪日频读数的新鲜度窗口（36 小时 = 容忍漏发一次日更）。
 * 单一实现：产品 `marketPulsePolicy`、`dashboardFearGreedModel`、`sentimentOptionsCardQuery`
 * 都从这里取值（先例 `etfFlowStaleAfterMs`）。界面判定与卡片读同一份口径。
 */
export const fearGreedStaleAfterMs = 36 * 60 * 60 * 1_000

/* 本能力自己的纯读口（③）：DVOL / VIX / BTC 窗口收益；带 store 的读口走根入口。 */
export {
  readDvol, readDvolSeries,
  type DvolReadResult, type DvolStoredPoint, type DvolSeriesPoint, type DvolSeriesQueryInput, type DvolSeriesResult
} from './volatility/dvolReading'
export { readVix, type VixReading, type VixStoredPoint } from './volatility/vixReading'
export { readBtcWindowReturn, type BtcDayClose } from './volatility/btcCloseReading'

/* 能力包两语码表的纯查表入口：产品侧旧文案键删除后，宿主仍可经这个入口读同一份句子。 */
export {
  sentimentText, resolveSentimentText, type SentimentTextLanguage, type SentimentTextTables
} from './i18n/tables'

/* 恐惧贪婪档位配置（纯数据，不依赖产品编排）。 */
export * from './analysis/fearGreedProfile'
export * from './analysis/analysisVocabulary'
