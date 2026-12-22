/**
 * market-watch 能力包按需读用的公开查询方法 id。
 *
 * 包内客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成，能力包不认识产品名。
 */
export const MARKET_WATCH_PUBLIC_QUERY_METHODS = {
  queryMarketDivergence: 'intelligence.queryMarketDivergence'
} as const

export type MarketWatchPublicQueryMethod =
  (typeof MARKET_WATCH_PUBLIC_QUERY_METHODS)[keyof typeof MARKET_WATCH_PUBLIC_QUERY_METHODS]
