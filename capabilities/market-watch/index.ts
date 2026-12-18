/**
 * market-watch 能力（子鼠 · 行情观察台）的公开入口。
 *
 * 迁移中（G11-1 阶段 1）：目录先建，公开入口暂转发 data-sources 中的旧实现；
 * G11-4 搬入实际文件后改为直接导出。manifest 与 lead agent 后补。
 */
export { parseBinanceSpotMarketPayload } from '../data-sources/adapters/metricParsers/binanceSpotMarketParser'
export {
  normalizeCoingeckoUpdatedAt,
  parseCoingeckoGlobalPayload
} from '../data-sources/adapters/metricParsers/coingeckoMarketParser'
export { classifyMarketStructureMetric } from '../data-sources/application/sourceClassifiers/marketStructureMetricClassifier'
export { evaluateMarketStructureRules } from '../data-sources/application/impactRules/marketStructureImpactRules'
