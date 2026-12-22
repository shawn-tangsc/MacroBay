/**
 * 「能不能进价格反应」只问两件事：**这是不是价格读数**、**它新不新鲜**。
 *
 * 属行情价格反应判据，归 market-watch。准入不看覆盖率；覆盖率不足的价格事实仍可引用，
 * 但提示词要求说明该窗口数据有缺口、读数可能失真。
 */
export const marketReactionEvidencePolicy = Object.freeze({
  /** 价格收益类度量的前缀：只有这一类事实是「价格反应」。 */
  priceMetricPrefix: 'price-return',
  requiredFreshness: 'fresh' as const,
  /** 覆盖率不足的取值：准入照旧通过，引用时要说明缺口。 */
  incompleteCoverage: 'not-comparable' as const
})

export function isMarketReactionFact(fact: Readonly<{ metric: string; freshness: string }>): boolean {
  return fact.metric.startsWith(marketReactionEvidencePolicy.priceMetricPrefix) &&
    fact.freshness === marketReactionEvidencePolicy.requiredFreshness
}

export function marketReactionFactCoverageIncomplete(fact: Readonly<{ comparability: string }>): boolean {
  return fact.comparability === marketReactionEvidencePolicy.incompleteCoverage
}
