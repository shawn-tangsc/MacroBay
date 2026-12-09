/**
 * Stable Market Intelligence public query IPC method ids.
 * Cross-product service consumers must use these ids with product IPC invoke.
 */

export const INTELLIGENCE_PUBLIC_QUERY_METHODS = {
  querySentimentSnapshot: 'intelligence.querySentimentSnapshot',
  querySentimentSeries: 'intelligence.querySentimentSeries',
  queryRelatedEvents: 'intelligence.queryRelatedEvents',
  queryImpactTimeline: 'intelligence.queryImpactTimeline',
  queryFearGreedSnapshot: 'intelligence.queryFearGreedSnapshot',
  querySentimentOptionsCard: 'intelligence.querySentimentOptionsCard',
  queryFundingRateHistory: 'intelligence.queryFundingRateHistory',
  queryOpenInterestHistory: 'intelligence.queryOpenInterestHistory',
  /** 合约拥挤度三项（2026-12-07）：只进图、不进六问快照；按需读，没有采集作业。 */
  queryLongShortRatio: 'intelligence.queryLongShortRatio',
  queryLiquidationMapReference: 'intelligence.queryLiquidationMapReference',
  queryFootprintDensity: 'intelligence.queryFootprintDensity',
  /** 驾驶舱读数（2026-12-08）：一个页面一次读，9 段各带 state/asOf/stale。 */
  queryCockpitReadings: 'intelligence.queryCockpitReadings',
  /** 抽屉三块（爆仓历史柱 / 实时爆仓列表 / 巨鲸）：全走库、零网络、进页面读一次。 */
  queryCockpitExtras: 'intelligence.queryCockpitExtras',
  queryMarketDivergence: 'intelligence.queryMarketDivergence',
  queryModuleSignalRead: 'intelligence.queryModuleSignalRead',
  queryCapitalConditionsSnapshot: 'intelligence.queryCapitalConditionsSnapshot',
  getSourceHealth: 'intelligence.getSourceHealth',
  getEvidenceExcerpt: 'intelligence.getEvidenceExcerpt'
} as const

export type IntelligencePublicQueryMethod =
  (typeof INTELLIGENCE_PUBLIC_QUERY_METHODS)[keyof typeof INTELLIGENCE_PUBLIC_QUERY_METHODS]
