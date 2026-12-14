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
/** 交给模型的数值最多保留的小数位：只去浮点尾巴，不做业务舍入（费率到 6 位足够，留 8 位兜底）。 */
const SNAPSHOT_NUMBER_DECIMALS = 8

/**
 * 读数在题面里怎么显示（2026-12-13 用户：`0.08297538%` 既不像人话又占 token）。
 *
 * 规则：**显示精度两位小数**；但绝对值小于 0.01 时保留到第一位有效数字（最多 6 位）——
 * 两位小数会把资金费率 0.000178% 显示成「0」，而那是「假 0」：模型会照着写「费率报 0%」，
 * 错的是这一层不是它（2026-12-08 真机踩过一次）。两位是**可读性**，不是**舍入到看不见**。
 */
function displayNumber(value: number): string {
  const magnitude = Math.abs(value)
  if (magnitude === 0) return '0'
  // 口径（用户 2026-12-13）：两位小数；绝对值 < 0.01 时**保留第一位有效数字**，不再多留一位。
  // 资金费率 -0.002168% → `-0.002%`（此前 `+ 1` 多留一位，印成 -0.0022%，偏离口径；2026-12-15 改）。
  const decimals = magnitude >= 0.01 ? 2 : Math.min(6, Math.max(2, Math.ceil(-Math.log10(magnitude))))
  return String(Number(value.toFixed(decimals)))
}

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
    // **原始精度原样给**（用户 2026-12-09）：这一层不再把小数裁成两位。
    // 2026-12-08 真机：BTC 费率 0.000178%、−0.002168%、0.003043% 全被裁成「0%」，模型只能照着写
    // 「报 0%」——假 0 是这一层造出来的，不是模型编的。数字怎么写由提示词规定，这里只负责给准。
    // 只做一件排版上的事：去掉浮点尾巴（`0.007847999999999999` → `0.007848`），不是舍入到两位。
    const raw = typeof fact.value === 'number' ? fact.value : Number(fact.value)
    const isPercent = fact.unit === 'percent'
    // 值有可读词就用它（档位、持仓态这类枚举值）：**kebab 不许出现在模型可读的文本里**。
    const readableValue = input.valueName?.(fact.metric, fact.value)
    const value = readableValue ?? (Number.isFinite(raw) ? displayNumber(raw) : String(fact.value ?? ''))
    const unit = readableValue !== undefined || fact.unit === null || fact.unit === undefined
      ? ''
      : isPercent ? '%' : fact.unit
    // 说的是**读数**截至这个时刻，不是这件事发生在几点。2026-12-09 真机：日历事实只有 event-name、
    // 没有 scheduled-at，题面里的「截至 07:00」被模型当成了发布时刻，正文就写出了凭空的 12:00/14:45 UTC。
    const when = fact.observedAt === null || fact.observedAt === undefined ? '' : `，读数截至 ${input.clock(fact.observedAt)}`
    /**
     * 这一行会**原样出现在读者的会话里**（2026-12-13 真机截图）：所以它是读者话，不是账本行。
     *
     * 三样东西不许再进这一行：
     * - `[e40]` 这类证据句柄：读者不知道它是什么，模型也只会把它抄进正文（校验解回用映射，不靠它）；
     * - 来源 id（`binance-futures-positioning` / `twelve-data-market`）：内部标识，读者要的是「这是几点的数」；
     * - 全精度数字（`0.08297538%`）：既不像人话，又把题面撑大。
     */
    return `${subject} ${metric} ${value}${unit}${when}`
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

/**
 * Q3 只认「还没发生」的日程（2026-12-11 真机：16:09Z 美国盘把 CPI / 初请 / EIA 写成
 * 「往后 8 小时待公布」，而它们最晚 16:05Z 就公布完了）。
 *
 * 判据：`scheduled-at` 的值**晚于本次 asOf** 才算「往后」。一条未来日程都没有时，
 * 这一问**一条日历读数都不给**——把 9 条已发布的日程平铺给它，它只能把过期的事写成待公布。
 * 名字/时刻/重要性目前还是三列平铺、彼此没有绑定，所以这里只做整体取舍；
 * 真正的按事件聚合在投影层（架构师那条线），聚合落地后这里换成按事件窗口过滤。
 */
function upcomingEventFacts(facts: readonly Fact[], asOfIso: string): readonly Fact[] {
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
  facts: readonly Fact[]
  /** 本次运行的 asOf：Q3 的 24 小时窗与它对齐。 */
  asOf: string
}>): readonly Readonly<{ id: 'previous' | 'judgement' | 'expectation' | 'plan' | 'chip'; facts: readonly Fact[] }>[] {
  return [
    { id: 'previous', facts: input.facts.filter(fact => Q1_METRICS.has(fact.metric)) },
    { id: 'judgement', facts: input.facts.filter(fact => Q2_METRICS.has(fact.metric)) },
    { id: 'expectation', facts: upcomingEventFacts(input.facts, input.asOf) },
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
/**
 * 「这场发布」这一问的硬上限（用户 2026-12-07：正文把当天所有指标一条条列出来，读起来像对账）。
 *
 * 12-07 那档快照里日历事实 83 条，按 metric 过滤等于全塞：模型照着一条条念。
 * 这一问只需要**这次真正相关的那一场**：主事件的事实 + 至多两条同批摘要。
 */
export const CALENDAR_EVENT_FACT_CAP = 8

/** 重要度排序：high 在最前，缺失算最低。 */
const IMPORTANCE_RANK: Readonly<Record<string, number>> = Object.freeze({ high: 3, medium: 2, low: 1 })

/**
 * 这一问只取「这一场」：按 subject（一场发布/一个指标的身份）分组，先取重要度最高、时刻最近的一场，
 * 其余同批最多再带两条摘要（名字 + 实际值）。返回条数恒不超过 `CALENDAR_EVENT_FACT_CAP`，
 * 不随日历行数增长。
 */
export function calendarEventFactsOf(facts: readonly Fact[]): readonly Fact[] {
  const events = facts.filter(fact => CALENDAR_EVENT_METRICS.has(fact.metric))
  if (events.length === 0) return []
  const keyOf = (fact: Fact): string => fact.subject ?? fact.evidenceRefId ?? fact.factId ?? 'unknown'
  const stampOf = (fact: Fact): number => Date.parse(fact.asOf ?? fact.observedAt ?? '') || 0
  const rankOf = (group: readonly Fact[]): number => Math.max(0, ...group.map(fact =>
    fact.metric === 'importance' ? IMPORTANCE_RANK[String(fact.value)] ?? 0 : 0))
  const groups = new Map<string, Fact[]>()
  for (const fact of events) groups.set(keyOf(fact), [...(groups.get(keyOf(fact)) ?? []), fact])
  const ordered = [...groups.values()].sort((left, right) =>
    rankOf(right) - rankOf(left) ||
    Math.max(...right.map(stampOf)) - Math.max(...left.map(stampOf)))
  const primary = ordered[0] ?? []
  // 主事件优先留「有数的」：名字/时刻/实际/预期/前值；超出上限的部分（同场的次要字段）先让位。
  const rankedPrimary = [...primary].sort((left, right) => {
    const priority = (fact: Fact): number => fact.metric === 'event-name' ? 0 : fact.metric === 'scheduled-at' ? 1 : 2
    return priority(left) - priority(right)
  })
  const chosen = rankedPrimary.slice(0, CALENDAR_EVENT_FACT_CAP - 2)
  // 同批其余事件：每个只带一条摘要，最多两条，让读者知道「同批还有别的」，但不逐项展开。
  for (const group of ordered.slice(1)) {
    if (chosen.length >= CALENDAR_EVENT_FACT_CAP) break
    const summary = group.find(fact => fact.metric === 'event-name') ?? group.find(fact => fact.metric === 'actual')
    if (summary !== undefined) chosen.push(summary)
  }
  return chosen.slice(0, CALENDAR_EVENT_FACT_CAP)
}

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
    { id: 'event', family: CALENDAR_SLICE_FAMILY.event, facts: calendarEventFactsOf(input.facts) },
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
    // 「这场发布」这一问按这一场取并设硬上限：不随日历行数增长（用户 2026-12-07）。
    if (input.profile.id === 'calendar-event' && question.id === 'event') facts = [...calendarEventFactsOf(input.facts)]
    // 族名原样透传：不带它，切出 0 条时就会空手问模型（2026-12-06 那次静默退回）。
    return { id: question.id, facts, ...(question.family === undefined ? {} : { family: question.family }) }
  })
}
