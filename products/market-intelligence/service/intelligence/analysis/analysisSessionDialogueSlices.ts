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

type Fact = Readonly<{
  metric: string; value: unknown; unit: string | null; observedAt: string | null; asOf?: string
  subject?: string; sourceLabel?: string; factId?: string; evidenceRefId?: string | null
}>

/**
 * 一条读数写成**一行人话**（用户 18:3x：别再把原始 JSON 倒进去）。
 *
 * 只留模型真要用的六样：句柄、主语、指标名、数值与单位、时点、来源。
 * `factId` / `comparability` / `confidence` / `freshness` / `domain` 这些内部字段一律不进消息。
 */
export function renderSessionSliceLines(input: Readonly<{
  facts: readonly Fact[]
  /** factId → `fN`、evidenceRefId → `eN`（与校验解回用同一份映射）。 */
  factHandleById: ReadonlyMap<string, string>
  evidenceHandleById: ReadonlyMap<string, string>
  /** 指标键 → 读者能读的名字（传 null 就用原键）。 */
  metricName: (metric: string) => string | null
  /** 时点格式化：只留到分钟，去掉 Z 与毫秒。 */
  clock: (iso: string) => string
}>): readonly string[] {
  return input.facts.map(fact => {
    const handle = fact.evidenceRefId !== null && fact.evidenceRefId !== undefined
      ? input.evidenceHandleById.get(fact.evidenceRefId)
      : fact.factId === undefined ? undefined : input.factHandleById.get(fact.factId)
    const subject = fact.subject ?? ''
    const metric = input.metricName(fact.metric) ?? fact.metric
    // 数值按人能读的精度给：百分比两位小数并去掉多余的 0；其它保持原样（金额/条数不四舍五入）。
    const raw = typeof fact.value === 'number' ? fact.value : Number(fact.value)
    const isPercent = fact.unit === 'percent'
    const value = Number.isFinite(raw)
      ? (isPercent ? String(Number(raw.toFixed(2))) : String(raw))
      : String(fact.value ?? '')
    const unit = fact.unit === null || fact.unit === undefined ? '' : isPercent ? '%' : fact.unit
    const when = fact.observedAt === null || fact.observedAt === undefined ? '' : `，截至 ${input.clock(fact.observedAt)}`
    const source = fact.sourceLabel === undefined ? '' : `，${fact.sourceLabel}`
    return `[${handle ?? '?'}] ${subject} ${metric} ${value}${unit}${when}${source}`
  })
}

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
