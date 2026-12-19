/**
 * 盘口五问的读数来自哪几个能力（⑥ 读口接线）。
 *
 * 盘口自己不拥有数据源、不建第二个读口：五问白名单里的读数分别由五个能力包的公开入口提供，
 * 产品的分析编排负责把它们的读数冻进本次快照（产品 → 能力的聚合归产品，见设计 §11.5.6 / §4.2），
 * 盘口只消费快照里的事实。这张表只做**归属登记**：profile 里出现一个新 metric 却不登记归属，
 * 守卫就红；能力包的 `dependsOn` 必须与这里的归属一致。
 */
export const sessionOpenReadingOwners: Readonly<Record<string, readonly string[]>> = Object.freeze({
  'market-watch': Object.freeze(['price-return-8h', 'price-return-24h', 'relative-return-2h']),
  derivatives: Object.freeze(['open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent']),
  'funds-ledger': Object.freeze(['etf-net-flow-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd']),
  sentiment: Object.freeze(['fear-greed-index', 'option-skew-risk-reversal-points', 'option-skew-change-5d-points']),
  'event-watch': Object.freeze(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])
})

/** 这些读数归属的能力 id（顺序与 `sessionOpenReadingOwners` 一致）。 */
export const sessionOpenReadingCapabilities: readonly string[] = Object.freeze(Object.keys(sessionOpenReadingOwners))

/** 某个 metric 归哪个能力；没登记就返回 `undefined`，不猜。 */
export function sessionOpenReadingOwnerOf(metric: string): string | undefined {
  for (const [capability, metrics] of Object.entries(sessionOpenReadingOwners)) {
    if (metrics.includes(metric)) return capability
  }
  return undefined
}
