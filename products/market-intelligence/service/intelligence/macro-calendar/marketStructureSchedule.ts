/**
 * **国际市场规则日程**：日期由规则算出来、不依赖任何日历源（2026-11 用户定，架构师裁形状）。
 *
 * 这一份只有**数据 + 纯函数**：不写库、不碰标准表、不做时区换算、不拼文案。日历线拿它去生成
 * 标准行（`row_kind='release'` / `event_type='financial-event'` / `countryCode='GLB'` /
 * `value_state='missing'` / `status='scheduled'`，只走 `upsertCalendarStandardRow`）。
 *
 * 三条口径，改之前先读：
 * 1. **日期一律是 UTC 日历日字符串**（`YYYY-MM-DD`）。这里没有「时刻」，也没有美东/北京换算——
 *    夏令时那两个日子我们**不维护**，那是时区库的职责（架构师 §四）。
 * 2. **规则与官方不一致时两端都留**：覆盖行只改「写进库的那一天」，规则算出来的那天照样返回并
 *    记一条差异，只报不删。删掉一端等于替官方做了决定。
 * 3. **月度期权到期只登记 id**：它的日期算法已经在期权到期那套规则里，这里绝不实现第二份。
 *
 * 规则里出现的指数名（四巫日同时是标普、道指的季度调整生效日；2/5/8/11 月末是 MSCI 季度调整；
 * 6 月最后周五是 Russell 年度重排；12 月第三个周五是纳斯达克100 年度重排）只是事实说明，
 * id 本身按「什么时候发生」命名，不用产品名当内部词汇。
 */
import { isUsEquityTradingDay, type UsEquityTradingDayClosures } from './tradingDayCalendar'

/** 单日规则：一条规则只会在某些月的某一天落一次。 */
export type MarketStructureRuleId =
  | 'market.quad-witching'
  | 'market.index-rebalance-quarterly'
  | 'market.index-rebalance-annual'
  | 'market.index-reconstitution-annual'
  | 'market.index-rebalance-mid-quarter'
  | 'market.monthly-options-expiry'
  | 'market.half-day-thanksgiving-next'
  | 'market.half-day-christmas-eve'
  | 'market.black-friday'

/** 区间规则：是「一段时间」，不是某一天。 */
export type MarketStructureRangeId =
  | 'market.tax-loss-harvest'
  | 'market.earnings-season'
  | 'market.year-end-window-dressing'

/** 0=周日 … 6=周六（与 `Date#getUTCDay` 同口径，不另立一套编号）。 */
type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6

type DayAnchor =
  /** 第 n 个星期几。 */
  | Readonly<{ kind: 'nth-weekday'; weekday: Weekday; nth: number }>
  /** 最后一个星期几。 */
  | Readonly<{ kind: 'last-weekday'; weekday: Weekday }>
  /** 本月最后一个工作日（周一至周五；市场假日不在这里判，那是读侧的事）。 */
  | Readonly<{ kind: 'last-business-day' }>
  /** 固定几号。 */
  | Readonly<{ kind: 'day-of-month'; day: number }>

export type MarketStructureDayRule = Readonly<{
  id: MarketStructureRuleId
  /** 在哪些月生成（1–12）；空数组表示每个月。 */
  months: readonly number[]
  anchor: DayAnchor
  /** 相对锚点再挪几天：感恩节次日 = 感恩节（11 月第四个周四）+ 1。 */
  dayOffset?: number
  /** 只有当天**确实是交易日**才算（半日市那条：12-24 落在周末就没有这一行）。 */
  tradingDayOnly?: boolean
  /** 日期算法不在本文件实现，登记到已有规则（月度期权到期）。 */
  deferTo?: 'options-expiry'
}>

/**
 * 七条单日规则。顺序就是写库时的稳定顺序（同一天多条时逐条生成，不合并）。
 *
 * 四巫日与「指数季度调整生效」**分成两条**（架构师 §一/§二）：它们同一天，但归属不同层——
 * 四巫日占自己的角标字形，季度调整是另一条事实。合并成一条会让读者以为当天只发生一件事。
 */
export const marketStructureDayRules: readonly MarketStructureDayRule[] = Object.freeze([
  { id: 'market.quad-witching', months: [3, 6, 9, 12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 } },
  { id: 'market.index-rebalance-quarterly', months: [3, 6, 9, 12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 } },
  { id: 'market.index-rebalance-annual', months: [12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 } },
  { id: 'market.index-reconstitution-annual', months: [6], anchor: { kind: 'last-weekday', weekday: 5 } },
  { id: 'market.index-rebalance-mid-quarter', months: [2, 5, 8, 11], anchor: { kind: 'last-business-day' } },
  // 只登记：日期与时刻由期权到期规则给（`optionsExpirySchedule`），这里不实现第二份算法。
  { id: 'market.monthly-options-expiry', months: [], anchor: { kind: 'last-weekday', weekday: 5 }, deferTo: 'options-expiry' },
  // 感恩节 = 11 月第四个周四；次日是半日市（源不给半日市，要自己维护）。
  { id: 'market.half-day-thanksgiving-next', months: [11], anchor: { kind: 'nth-weekday', weekday: 4, nth: 4 }, dayOffset: 1, tradingDayOnly: true },
  // 12-24 半日市；落在周末就没有这一天。
  { id: 'market.half-day-christmas-eve', months: [12], anchor: { kind: 'day-of-month', day: 24 }, tradingDayOnly: true },
  /**
   * **黑色星期五**（用户 2026-11）：感恩节次日，既是半日市、**也是仓位变化日**——
   * 两件事，不能因为来源已给半日市就把结构日一起吞掉。所以它是一条**独立的结构日规则**，
   * 不参与「来源已有半日市就跳过」那条去重（那条只作用于半日市标记本身）。
   */
  { id: 'market.black-friday', months: [11], anchor: { kind: 'nth-weekday', weekday: 4, nth: 4 }, dayOffset: 1 }
].map((rule) => Object.freeze(rule as MarketStructureDayRule)))

export type MarketStructureRangeRule = Readonly<{
  id: MarketStructureRangeId
  /** 起始 `MM-DD`；固定起点的区间用它。 */
  from: string
  /** 结束 `MM-DD`（含当天）。 */
  to: string
}>

/**
 * 三条区间规则（架构师 §三：不进月格，只在区间内的日期于当日列表顶部出一行，且不参与当天条数）。
 *
 * - 税损收割季：10-01 到 12-31，整段。
 * - 财报季：1/4/7/10 月**从中旬起约六周**——写成「15 号起 42 天」这个定值：`15` 与 `42` 是
 *   规则本身，不是每年现编的两个数；6 周 = 42 天，含首尾。
 * - 年末 window dressing：12 月最后两周 = 12-18 起（14 天含端点）。
 */
export const marketStructureRangeRules: readonly MarketStructureRangeRule[] = Object.freeze([
  { id: 'market.tax-loss-harvest', from: '10-01', to: '12-31' },
  { id: 'market.earnings-season', from: '01-15', to: '02-25' },
  { id: 'market.earnings-season', from: '04-15', to: '05-26' },
  { id: 'market.earnings-season', from: '07-15', to: '08-25' },
  { id: 'market.earnings-season', from: '10-15', to: '11-25' },
  { id: 'market.year-end-window-dressing', from: '12-18', to: '12-31' }
].map((rule) => Object.freeze(rule as MarketStructureRangeRule)))

/** 一条生成出来的单日：`basis` 让排查看得出这天是规则算的，还是官方覆盖行给的。 */
export type MarketStructureDay = Readonly<{
  ruleId: MarketStructureRuleId
  day: string
  basis: 'rule' | 'override'
}>

export type MarketStructureRange = Readonly<{ ruleId: MarketStructureRangeId; from: string; to: string }>

/** 年度覆盖行：官方改期时**只加这一行**，规则代码不动。 */
export type MarketStructureOverride = Readonly<{
  ruleId: MarketStructureRuleId
  /** 覆盖哪一年（UTC 年）。 */
  year: number
  day: string
  /** 为什么改、改成了哪天；写给人看，不参与计算。 */
  reason: string
  source: string
}>

/** 规则与覆盖不一致：两端都留着，这里各记一条（只报不删）。 */
export type MarketStructureDifference = Readonly<{
  ruleId: MarketStructureRuleId
  year: number
  rule: string
  override: string
}>

export type MarketStructureSchedule = Readonly<{
  days: readonly MarketStructureDay[]
  ranges: readonly MarketStructureRange[]
  /** 只登记 id、日期由别的规则给的条（月度期权到期）。 */
  deferred: readonly Readonly<{ ruleId: MarketStructureRuleId; deferTo: 'options-expiry' }>[]
  differences: readonly MarketStructureDifference[]
}>

/** 一个月里第 n 个星期几；这个月没有第 n 个时返回 `undefined`。 */
export function nthWeekdayOfMonth(year: number, month: number, weekday: Weekday, nth: number): string | undefined {
  const first = new Date(Date.UTC(year, month - 1, 1))
  const offset = (weekday - first.getUTCDay() + 7) % 7
  const day = 1 + offset + (nth - 1) * 7
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate()
  return day > lastDay ? undefined : isoDay(year, month, day)
}

/** 一个月里最后一个星期几。 */
export function lastWeekdayOfMonth(year: number, month: number, weekday: Weekday): string {
  const last = new Date(Date.UTC(year, month, 0))
  const offset = (last.getUTCDay() - weekday + 7) % 7
  return new Date(last.getTime() - offset * 86_400_000).toISOString().slice(0, 10)
}

/** 一个月里最后一个工作日（周一至周五；市场假日由读侧叠加，这里不猜）。 */
export function lastBusinessDayOfMonth(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0))
  const weekday = last.getUTCDay()
  // 周六退一天到周五，周日退两天到周五。
  const shift = weekday === 6 ? 1 : weekday === 0 ? 2 : 0
  return new Date(last.getTime() - shift * 86_400_000).toISOString().slice(0, 10)
}

function isoDay(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function addDays(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** 规则在某一月落的那一天（未套覆盖行、未判交易日）。 */
function ruleDayOfMonth(rule: MarketStructureDayRule, year: number, month: number): string | undefined {
  const base = rule.anchor.kind === 'nth-weekday' ? nthWeekdayOfMonth(year, month, rule.anchor.weekday, rule.anchor.nth)
    : rule.anchor.kind === 'last-weekday' ? lastWeekdayOfMonth(year, month, rule.anchor.weekday)
      : rule.anchor.kind === 'last-business-day' ? lastBusinessDayOfMonth(year, month)
        : isoDay(year, month, rule.anchor.day)
  if (base === undefined) return undefined
  return rule.dayOffset === undefined ? base : addDays(base, rule.dayOffset)
}

/**
 * 生成窗口内的规则日程。**幂等**：同样的入参跑两遍，逐条相等（纯函数，没有「今天」）。
 *
 * `afterDay` 是窗口起点（含当天），`months` 与期权到期那套同口径（默认 14 个月 = 一年 + 两个月余量）。
 * 判据都在这里：窗口裁剪、半日市「只有交易日才算」、覆盖行替换与差异报告。
 */
export function marketStructureSchedule(input: Readonly<{
  afterDay: string
  months?: number
  overrides?: readonly MarketStructureOverride[]
  /** 市场假日：半日市那天是不是交易日要按它判（源给的休市表）。 */
  closures?: UsEquityTradingDayClosures
}>): MarketStructureSchedule {
  const after = input.afterDay.slice(0, 10)
  const anchor = new Date(`${after}T00:00:00.000Z`)
  const months = input.months ?? 14
  if (Number.isNaN(anchor.getTime()) || !Number.isInteger(months) || months <= 0) {
    return Object.freeze({ days: Object.freeze([]), ranges: Object.freeze([]), deferred: Object.freeze([]), differences: Object.freeze([]) })
  }
  const start = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1))
  const end = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth() + months, 1))
  const inWindow = (day: string): boolean => day >= after && day < end.toISOString().slice(0, 10)

  const overrides = input.overrides ?? []
  const days: MarketStructureDay[] = []
  const differences: MarketStructureDifference[] = []
  const deferred: Array<Readonly<{ ruleId: MarketStructureRuleId; deferTo: 'options-expiry' }>> = []

  for (const rule of marketStructureDayRules) {
    if (rule.deferTo !== undefined) {
      // 只登记：日期与时刻由期权到期规则给，这里绝不实现第二份算法。
      if (deferred.every((entry) => entry.ruleId !== rule.id)) deferred.push(Object.freeze({ ruleId: rule.id, deferTo: rule.deferTo }))
      continue
    }
    for (let cursor = new Date(start); cursor < end; cursor = new Date(Date.UTC(cursor.getUTCFullYear(), cursor.getUTCMonth() + 1, 1))) {
      const year = cursor.getUTCFullYear()
      const month = cursor.getUTCMonth() + 1
      if (rule.months.length > 0 && !rule.months.includes(month)) continue
      const ruleDay = ruleDayOfMonth(rule, year, month)
      if (ruleDay === undefined) continue
      const override = overrides.find((entry) => entry.ruleId === rule.id && entry.year === year)
      /** 当天的**生效日**：有覆盖行用覆盖行，没有就用规则。 */
      const effective = override?.day ?? ruleDay
      if (!inWindow(effective)) continue
      // 半日市这类：生效日不是交易日就没有这一行（12-24 落在周末、感恩节次日被休市表划掉）。
      if (rule.tradingDayOnly === true && !isUsEquityTradingDay(effective, input.closures)) continue
      if (override === undefined) {
        days.push(Object.freeze({ ruleId: rule.id, day: ruleDay, basis: 'rule' }))
        continue
      }
      days.push(Object.freeze({ ruleId: rule.id, day: override.day, basis: 'override' }))
      if (override.day !== ruleDay && inWindow(ruleDay)) {
        // 两端都留：规则算出来的那天照样是一条，差异另记一条，只报不删。
        days.push(Object.freeze({ ruleId: rule.id, day: ruleDay, basis: 'rule' }))
        differences.push(Object.freeze({ ruleId: rule.id, year, rule: ruleDay, override: override.day }))
      }
    }
  }

  const ranges: MarketStructureRange[] = []
  for (let year = start.getUTCFullYear(); year <= end.getUTCFullYear(); year += 1) {
    for (const rule of marketStructureRangeRules) {
      const from = `${year}-${rule.from}`
      const to = `${year}-${rule.to}`
      // 区间与窗口有交集才给（端点相接不算：区间结束当天 < 窗口起点就没有这一条）。
      if (to < after || from >= end.toISOString().slice(0, 10)) continue
      ranges.push(Object.freeze({ ruleId: rule.id, from, to }))
    }
  }

  days.sort((left, right) => left.day.localeCompare(right.day) || left.ruleId.localeCompare(right.ruleId))
  ranges.sort((left, right) => left.from.localeCompare(right.from) || left.ruleId.localeCompare(right.ruleId))
  return Object.freeze({
    days: Object.freeze(days), ranges: Object.freeze(ranges), deferred: Object.freeze(deferred),
    differences: Object.freeze(differences)
  })
}
