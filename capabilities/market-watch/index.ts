/**
 * market-watch 能力（子鼠 · 行情观察台）的公开入口。
 *
 * 主进程/服务的唯一运行时入口：只导出服务与契约（不导出 `.tsx`/CSS；渲染层走 `./ui` 与 `./browser`）。
 * 声明与角色数据也经这里转出，产品与平台只当数据读。
 *
 * 迁移中（W2 第一批 · ① 契约/声明）：行情源项解析器（`binanceSpotMarketParser` / `coingeckoMarketParser`）
 * 与市场结构判读（`classifyMarketStructureMetric` / `evaluateMarketStructureRules`）仍从 data-sources /
 * intelligence 转发，G11-4 随另一批搬入后改为本包直出。`macro-market` 行情半与本包读口按层随后续批次搬入。
 */
export { marketWatchCapabilityManifest, type MarketWatchCapabilityManifest } from './capability.manifest'
export {
  MARKET_WATCH_RAT_AGENT_ID,
  marketWatchAgentDeclarations,
  type MarketWatchAgentDeclaration
} from './agents/roles'

export { parseBinanceSpotMarketPayload } from '../data-sources/adapters/metricParsers/binanceSpotMarketParser'
export {
  normalizeCoingeckoUpdatedAt,
  parseCoingeckoGlobalPayload
} from '../data-sources/adapters/metricParsers/coingeckoMarketParser'
export * from './macro-market/marketQuoteSeries'
export * from './macro-market/macroMarketStore'
export { classifyMarketStructureMetric } from '@capabilities/intelligence'
export { evaluateMarketStructureRules } from '@capabilities/intelligence'
