/**
 * derivatives 能力包按需读用的公开查询方法 id（T2）。
 *
 * 包内客户端只写方法 id、不写产品 id：实际路由由平台 `invokeRegisteredMethod` 查生成表
 * `products/generated/productServiceRoutes.ts` 完成，能力包不认识产品名。
 */
export const DERIVATIVES_PUBLIC_QUERY_METHODS = {
  queryLongShortRatio: 'intelligence.queryLongShortRatio',
  queryLiquidationMapReference: 'intelligence.queryLiquidationMapReference',
  queryFootprintDensity: 'intelligence.queryFootprintDensity',
  queryCockpitReadings: 'intelligence.queryCockpitReadings',
  queryCockpitExtras: 'intelligence.queryCockpitExtras',
  queryFundingRateHistory: 'intelligence.queryFundingRateHistory',
  queryOpenInterestHistory: 'intelligence.queryOpenInterestHistory'
} as const

export type DerivativesPublicQueryMethod =
  (typeof DERIVATIVES_PUBLIC_QUERY_METHODS)[keyof typeof DERIVATIVES_PUBLIC_QUERY_METHODS]
