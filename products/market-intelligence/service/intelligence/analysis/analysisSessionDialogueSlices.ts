/**
 * 盘口五问的**读数切片**（用户 17:3x：每问只带它需要的那几样，不重发整份快照）。
 *
 * 指标分组来自 skill 那张「每问取数清单」：
 * - Q1：价格收益（15m / 2h / 24h / 3d）与跨资产相对强弱；
 * - Q2：持仓变化与名义额、费率、ETF 净流、恐惧贪婪、期权偏斜；
 * - Q3：**24 小时内**的在场事件（日历发布），不再把 16 场 × 6 字段全塞；
 * - Q4 / Q5：不带新数据（Q4 只用前文的数，Q5 只出芯片）。
 */
const Q1_METRICS: ReadonlySet<string> = new Set([
  'price-return-15m', 'price-return-2h', 'price-return-24h', 'price-return-3d', 'relative-return-2h'
])
const Q2_METRICS: ReadonlySet<string> = new Set([
  'open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent',
  'etf-net-flow-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd', 'fear-greed-index',
  'option-skew-risk-reversal-points', 'option-skew-change-5d-points'
])
const EVENT_METRICS: ReadonlySet<string> = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])

type Fact = Readonly<{ metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string }>

/** Q3 只要 24 小时内的事件：按事实自己的 asOf/observedAt 判，读不到时间就不带（宁缺不误）。 */
function withinLastDay(fact: Fact, nowIso: string): boolean {
  const stamp = fact.asOf ?? fact.observedAt
  if (stamp === null || stamp === undefined) return false
  const then = Date.parse(stamp)
  const now = Date.parse(nowIso)
  if (!Number.isFinite(then) || !Number.isFinite(now)) return false
  return now - then <= 24 * 60 * 60 * 1000
}

export function sessionOpenSlicesOf(input: Readonly<{
  facts: readonly Fact[]
  /** 本次运行的 asOf：Q3 的 24 小时窗与它对齐。 */
  asOf: string
}>): readonly Readonly<{ id: 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'; facts: readonly Fact[] }>[] {
  return [
    { id: 'previous', facts: input.facts.filter(fact => Q1_METRICS.has(fact.metric)) },
    { id: 'judgement', facts: input.facts.filter(fact => Q2_METRICS.has(fact.metric)) },
    { id: 'expectation', facts: input.facts.filter(fact => EVENT_METRICS.has(fact.metric) && withinLastDay(fact, input.asOf)) },
    { id: 'plan', facts: [] },
    { id: 'chip', facts: [] }
  ]
}
