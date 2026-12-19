/**
 * 盘口五问的读数切片（② 层从产品的 `analysisSessionDialogueSlices.ts` 搬入）。
 *
 * 指标分组来自 skill 那张「每问取数清单」：
 * - Q1：只有 8 小时价格收益（给了别的窗口，模型会拿 24 小时的数说成 8 小时）；
 * - Q2（原因）：持仓变化与名义额、费率、ETF 净流、恐惧贪婪、期权偏斜；
 * - Q3：24 小时内的在场事件（日历发布）；
 * - Q4 / Q5：不带新数据（Q4 只用前文的数，Q5 只出芯片）。
 */
export type SessionOpenSliceFact = Readonly<{
  metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string
  subject?: string; sourceLabel?: string; factId?: string; evidenceRefId?: string | null
}>

const Q1_METRICS: ReadonlySet<string> = new Set(['price-return-8h'])
const Q2_METRICS: ReadonlySet<string> = new Set([
  'open-interest-change-24h-pct', 'open-interest-notional-usd', 'funding-rate-percent',
  'etf-net-flow-usd', 'etf-net-flow-5d-usd', 'etf-net-flow-20d-usd', 'fear-greed-index',
  'option-skew-risk-reversal-points', 'option-skew-change-5d-points'
])
const EVENT_METRICS: ReadonlySet<string> = new Set(['scheduled-at', 'scheduled-date', 'event-name', 'importance'])

/**
 * Q3 只认「还没发生」的日程（2026-12-11 真机：16:09Z 美国盘把 CPI / 初请 / EIA 写成
 * 「往后 8 小时待公布」，而它们最晚 16:05Z 就公布完了）。
 *
 * 判据：`scheduled-at` 的值**晚于本次 asOf** 才算「往后」。一条未来日程都没有时，
 * 这一问**一条日历读数都不给**——把 9 条已发布的日程平铺给它，它只能把过期的事写成待公布。
 */
function upcomingEventFacts(facts: readonly SessionOpenSliceFact[], asOfIso: string): readonly SessionOpenSliceFact[] {
  const now = Date.parse(asOfIso)
  if (!Number.isFinite(now)) return []
  const hasUpcoming = facts.some(fact => {
    if (fact.metric !== 'scheduled-at') return false
    const at = typeof fact.value === 'string' ? Date.parse(fact.value) : NaN
    return Number.isFinite(at) && at > now
  })
  return hasUpcoming ? facts.filter(fact => EVENT_METRICS.has(fact.metric)) : []
}

export function sessionOpenSlicesOf(input: Readonly<{
  facts: readonly SessionOpenSliceFact[]
  /** 本次运行的 asOf：Q3 的 24 小时窗与它对齐。 */
  asOf: string
}>): readonly Readonly<{ id: 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'; facts: readonly SessionOpenSliceFact[] }>[] {
  return [
    { id: 'previous', facts: input.facts.filter(fact => Q1_METRICS.has(fact.metric)) },
    { id: 'judgement', facts: input.facts.filter(fact => Q2_METRICS.has(fact.metric)) },
    { id: 'expectation', facts: upcomingEventFacts(input.facts, input.asOf) },
    { id: 'plan', facts: [] },
    { id: 'chip', facts: [] }
  ]
}
