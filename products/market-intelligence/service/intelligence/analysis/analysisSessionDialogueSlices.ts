import type { SessionOpenQuestionId } from './analysisSessionDialoguePrototype'
import { CALENDAR_QUESTION_FAMILIES, type SessionProfile } from './analysisSessionProfiles'
/**
 * 盘口五问的**读数切片**（用户 17:3x：每问只带它需要的那几样，不重发整份快照）。
 *
 * 指标分组来自 skill 那张「每问取数清单」：
 * - Q1：**只有 8 小时价格收益**（用户 18:4x：这一段就讲过去 8 小时；给了别的窗口，
 *   模型会拿 24 小时的数说成 8 小时，那是冒充）；
 * - Q2（原因）：持仓变化与名义额、费率、ETF 净流、恐惧贪婪、期权偏斜；
 * - Q3：**24 小时内**的在场事件（日历发布），不再把 16 场 × 6 字段全塞；
 * - Q4 / Q5：不带新数据（Q4 只用前文的数，Q5 只出芯片）。
 */
const Q1_METRICS: ReadonlySet<string> = new Set(['price-return-8h'])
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
  /**
   * 事实的**值** → 读者可读词（档位 `extreme-fear` → 「极端恐惧」）。
   *
   * 不传这个口，kebab 值就会原样进提示词，模型再把它抄进正文——2026-12-07 真机那条。
   */
  valueName?: (metric: string, value: unknown) => string | undefined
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
    // 值有可读词就用它（档位、持仓态这类枚举值）：**kebab 不许出现在模型可读的文本里**。
    const readableValue = input.valueName?.(fact.metric, fact.value)
    const value = readableValue ?? (Number.isFinite(raw)
      ? (isPercent ? String(Number(raw.toFixed(2))) : String(raw))
      : String(fact.value ?? ''))
    const unit = readableValue !== undefined || fact.unit === null || fact.unit === undefined
      ? ''
      : isPercent ? '%' : fact.unit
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

/**
 * 辰龙（日历发布解读）的切片（用户 2026-12-06 22:2x）：七问各取自己那一块。
 *
 * - Q1 这场发布：事件本身（名字、时刻、实际/预期/前值、重要性）；
 * - Q2 关键变量：利率与美元黄金（阈值要从这些读数里读，读不到就写缺口）；
 * - Q3 传导：跨资产价格收益（15 分钟到 3 天）与相对强弱；
 * - Q4 定价：政策路径读数 + 跨资产 15 分钟反应；
 * - Q5/Q6/Q7 不带新数据（情景、动作、芯片都基于前文）。
 */

/** 这一问要的是哪一族读数：切出 0 条时用来说「缺的是哪一族」，不许画成空段落。 */
export type SessionSliceFamily = Readonly<{ zh: string; en: string }>

/** 族名只有一份（在档位配置里）：旧切片函数也读它，两处各写一句必然会漂。 */
const CALENDAR_SLICE_FAMILY = CALENDAR_QUESTION_FAMILIES
const CALENDAR_EVENT_METRICS: ReadonlySet<string> = new Set(['event-name', 'scheduled-at', 'importance', 'actual', 'consensus', 'previous', 'revision'])
const CALENDAR_VARIABLE_METRICS: ReadonlySet<string> = new Set([
  'us-10y-yield', 'us-10y-yield-change-1d', 'us-10y-real-yield', 'us-10y-real-yield-change-1d',
  'us-2y-yield', 'us-2y-yield-change-1d', 'us-10y-breakeven-inflation', 'us-10y-2y-term-spread',
  'dollar-index-level', 'dollar-index-return-15m', 'dollar-index-return-1h', 'dollar-index-return-24h',
  'gold-price-usd-oz', 'cpi-12-month-percent'
])
const CALENDAR_TRANSMISSION_METRICS: ReadonlySet<string> = new Set([
  'price-return-15m', 'price-return-2h', 'price-return-8h', 'price-return-24h', 'price-return-3d', 'relative-return-2h',
  'funding-rate-percent'
])
const CALENDAR_PRICING_METRICS: ReadonlySet<string> = new Set([
  'policy-next-meeting-date', 'policy-implied-probability', 'policy-implied-probability-change-24h',
  // T5 的触发值（Chief 2026-12-06）：数据线把这一条补进快照事实后，定价这一问就能引用
  // 「触发值 + 观测日」；读不到就不进切片，模型按缺口写，不许自己拿分布相减。
  'policy-expectation-change-24h',
  'policy-target-range', 'policy-last-decision-vote', 'price-return-15m'
])

export function calendarEventSlicesOf(input: Readonly<{
  facts: readonly Fact[]
  asOf: string
}>): readonly Readonly<{ id: 'event' | 'variables' | 'transmission' | 'pricing' | 'scenarios' | 'plan' | 'chip'; facts: readonly Fact[]; family?: SessionSliceFamily }>[] {
  return [
    { id: 'event', family: CALENDAR_SLICE_FAMILY.event, facts: input.facts.filter(fact => CALENDAR_EVENT_METRICS.has(fact.metric)) },
    { id: 'variables', family: CALENDAR_SLICE_FAMILY.variables, facts: input.facts.filter(fact => CALENDAR_VARIABLE_METRICS.has(fact.metric)) },
    { id: 'transmission', family: CALENDAR_SLICE_FAMILY.transmission, facts: input.facts.filter(fact => CALENDAR_TRANSMISSION_METRICS.has(fact.metric)) },
    { id: 'pricing', family: CALENDAR_SLICE_FAMILY.pricing, facts: input.facts.filter(fact => CALENDAR_PRICING_METRICS.has(fact.metric)) },
    { id: 'scenarios', facts: [] },
    { id: 'plan', facts: [] },
    { id: 'chip', facts: [] }
  ]
}

/**
 * 按**档位配置**切片（2026-12-06 23:0x 参数化）：每一问只带它自己白名单里的读数，
 * 24 小时事件那条照旧按事实自己的时刻过滤。新增一档＝新增一份配置，不改这里。
 */
export function profileSlicesOf(input: Readonly<{
  profile: SessionProfile
  facts: readonly Fact[]
  asOf: string
}>): readonly Readonly<{ id: SessionOpenQuestionId; facts: readonly Fact[]; family?: SessionSliceFamily }>[] {
  return input.profile.questions.map((question) => {
    const wanted = new Set(question.metrics)
    let facts = input.facts.filter(fact => wanted.has(fact.metric))
    // 这一问限定了标的就只留那几个（按 `subject` 精确匹配）；没写就不过滤，向后兼容。
    if (question.subjects !== undefined) {
      const subjects = new Set(question.subjects)
      facts = facts.filter(fact => typeof fact.subject === 'string' && subjects.has(fact.subject))
    }
    if (question.recentEvents === true) facts = facts.filter(fact => withinLastDay(fact, input.asOf))
    // 族名原样透传：不带它，切出 0 条时就会空手问模型（2026-12-06 那次静默退回）。
    return { id: question.id, facts, ...(question.family === undefined ? {} : { family: question.family }) }
  })
}
