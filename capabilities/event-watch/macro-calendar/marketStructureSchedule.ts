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
import {
  isUsEquityTradingDay, nextUsEquityTradingDay, previousUsEquityTradingDay, type UsEquityTradingDayClosures
} from './tradingDayCalendar'

/**
 * 规则 → 事件码。**只有这一处映射**：读侧、写侧、用例都调它，不各拼一次。
 * 与期权到期同一个码形（`evt.*`），这样「事件型」的过滤、图标、分组都不必为它开新分支。
 */
const EVENT_KEY_BY_RULE: Readonly<Record<MarketStructureRuleId, string>> = Object.freeze({
  'market.quad-witching': 'evt.quad-witching',
  'market.index-rebalance-quarterly': 'evt.index-rebalance-quarterly',
  'market.index-rebalance-annual': 'evt.index-rebalance-annual',
  'market.index-reconstitution-annual': 'evt.index-reconstitution-annual',
  'market.index-rebalance-mid-quarter': 'evt.index-rebalance-mid-quarter',
  'market.monthly-options-expiry': 'evt.options-expiry',
  'market.half-day-thanksgiving-next': 'evt.half-day-thanksgiving-next',
  'market.half-day-christmas-eve': 'evt.half-day-christmas-eve',
  'market.black-friday': 'evt.black-friday'
})

const RULE_BY_EVENT_KEY: Readonly<Record<string, MarketStructureRuleId>> = Object.freeze(
  Object.fromEntries(Object.entries(EVENT_KEY_BY_RULE).map(([ruleId, eventKey]) => [eventKey, ruleId as MarketStructureRuleId]))
)

export function marketStructureEventKey(ruleId: MarketStructureRuleId): string {
  return EVENT_KEY_BY_RULE[ruleId]
}

/** 事件码 → 规则 id 的反查（详情解读按事件码取规则，不在界面另抄一张码表）。 */
export function marketStructureRuleIdOfEventKey(eventNameKey: string | undefined): MarketStructureRuleId | undefined {
  return eventNameKey === undefined ? undefined : RULE_BY_EVENT_KEY[eventNameKey]
}

/**
 * **结构日事件码，顺序即优先级**（Chief 2026-12-01）：同一天有几条结构日时，格子里把它们连成一行、
 * 当日列表那一组也按这个顺序排；读者最关心的是四巫日，所以它在最前。
 */
export const marketStructureNamePriority: readonly string[] = Object.freeze([
  'evt.quad-witching',
  'evt.index-rebalance-quarterly',
  'evt.index-rebalance-annual',
  'evt.index-reconstitution-annual',
  'evt.index-rebalance-mid-quarter',
  'evt.black-friday'
])

/** 哪些事件码算「结构日」（不含顺序含义的读法；集合就是上面那份表）。 */
export const marketStructureEventKeys: readonly string[] = marketStructureNamePriority

/** 这一行的排序位次：越小越靠前，不认识的码排最后。 */
export function marketStructurePriorityOf(eventNameKey: string | undefined): number {
  const index = eventNameKey === undefined ? -1 : marketStructureNamePriority.indexOf(eventNameKey)
  return index < 0 ? marketStructureNamePriority.length : index
}

/** 一条事件是不是结构日：**判据只有这一个**，月格、当日列表、时钟环都问它。 */
export function isMarketStructureEvent(event: Readonly<{ eventNameKey?: string }>): boolean {
  return event.eventNameKey !== undefined && marketStructureEventKeys.includes(event.eventNameKey)
}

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

/** 同一个事件的**相位**（架构师 2026-12-02）：单点规则必须写 `single`，不许留空。 */
export type MarketStructurePhase = 'announcement' | 'execution' | 'effective' | 'single'

/**
 * 这一天在**一天里的什么时候**。与相位分开存（架构师 2026-12-02）：同一相位换市场就变，
 * 不许由相位推出时点。
 */
export type MarketStructureDayTiming = 'after-close' | 'close' | 'open' | 'all-day'

/** 这个日期**从哪来**（架构师 2026-12-02）：不复用 `releaseTimeSource`——那个说的是时刻。 */
export type MarketStructureDateBasis = 'official' | 'rule-derived'

/**
 * 一条规则可以产出**同一个族里的几个时点**（架构师 2026-12-02：一套规则、一个族、三行归位）。
 *
 * 位移按**交易日**算，不按日历日：第三个周五之后的第一个交易日才是生效日，跨周末/假日时
 * 「+1 天」会落到周六。`from: 'effective'` 让序号式的口径（如「生效前第 6 个交易日」）
 * 从生效日往回数，不在调用点先换成「相对执行日 −5」这种看不清来历的数字。
 */
export type MarketStructureTimepointRule = Readonly<{
  phase: Exclude<MarketStructurePhase, 'single'>
  dayTiming: MarketStructureDayTiming
  dateBasis: MarketStructureDateBasis
  /** 从哪一天起算：`anchor`＝规则锚点当天（第三个周五）；`effective`＝锚点之后第一个交易日。 */
  from?: 'anchor' | 'effective'
  /** 相对起算点再挪几个交易日（负数向前）。缺省 0。 */
  tradingDays?: number
}>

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
  /** 多时点规则：给了它就按它扩展成同族几行；缺省是单点（`phase: 'single'`）。 */
  timepoints?: readonly MarketStructureTimepointRule[]
  /** 单点规则的时点与出处（多时点规则不用这两项）。 */
  singleDayTiming?: MarketStructureDayTiming
  singleDateBasis?: MarketStructureDateBasis
}>

/**
 * 七条单日规则。顺序就是写库时的稳定顺序（同一天多条时逐条生成，不合并）。
 *
 * 四巫日与「指数季度调整生效」**分成两条**（架构师 §一/§二）：它们同一天，但归属不同层——
 * 四巫日占自己的角标字形，季度调整是另一条事实。合并成一条会让读者以为当天只发生一件事。
 */
export const marketStructureDayRules: readonly MarketStructureDayRule[] = Object.freeze([
  // 四巫日：Cboe 官方到期日历（2026 那版）指到第三个周五，属于有第一手出处的日期。
  {
    id: 'market.quad-witching', months: [3, 6, 9, 12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 },
    singleDayTiming: 'close', singleDateBasis: 'official'
  },
  /**
   * 指数季度调整：**执行**在第三个周五（尾盘按收盘价），**生效**是之后第一个交易日开盘。
   * 两个时点、一个族——以前只有执行那一天，读者以为「生效」就是第三个周五。
   * 出处只有规则推算（标普公告取不到，2026-12-02 实测四个地址全 403），所以 `rule-derived`。
   */
  {
    id: 'market.index-rebalance-quarterly', months: [3, 6, 9, 12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 },
    timepoints: [
      { phase: 'execution', dayTiming: 'close', dateBasis: 'rule-derived' },
      { phase: 'effective', dayTiming: 'open', dateBasis: 'rule-derived', tradingDays: 1 }
    ]
  },
  /**
   * 纳指 100 年度重排：三个时点（Nasdaq 方法学 PDF 一手直读）。
   * 公告＝生效前第 6 个交易日收盘后；执行＝第三个周五收盘；生效＝之后第一个交易日开盘。
   * 三个都有第一手出处，`official`。
   */
  {
    id: 'market.index-rebalance-annual', months: [12], anchor: { kind: 'nth-weekday', weekday: 5, nth: 3 },
    timepoints: [
      { phase: 'announcement', dayTiming: 'after-close', dateBasis: 'official', from: 'effective', tradingDays: -6 },
      { phase: 'execution', dayTiming: 'close', dateBasis: 'official' },
      { phase: 'effective', dayTiming: 'open', dateBasis: 'official', tradingDays: 1 }
    ]
  },
  { id: 'market.index-reconstitution-annual', months: [6], anchor: { kind: 'last-weekday', weekday: 5 }, singleDateBasis: 'rule-derived' },
  { id: 'market.index-rebalance-mid-quarter', months: [2, 5, 8, 11], anchor: { kind: 'last-business-day' }, singleDateBasis: 'rule-derived' },
  // 只登记：日期与时刻由期权到期规则给（`optionsExpirySchedule`），这里不实现第二份算法。
  { id: 'market.monthly-options-expiry', months: [], anchor: { kind: 'last-weekday', weekday: 5 }, deferTo: 'options-expiry' },
  // 感恩节 = 11 月第四个周四；次日是半日市（源不给半日市，要自己维护）。
  { id: 'market.half-day-thanksgiving-next', months: [11], anchor: { kind: 'nth-weekday', weekday: 4, nth: 4 }, dayOffset: 1, tradingDayOnly: true, singleDateBasis: 'rule-derived' },
  // 12-24 半日市；落在周末就没有这一天。
  { id: 'market.half-day-christmas-eve', months: [12], anchor: { kind: 'day-of-month', day: 24 }, tradingDayOnly: true, singleDateBasis: 'rule-derived' },
  /**
   * **黑色星期五**（用户 2026-11）：感恩节次日，既是半日市、**也是仓位变化日**——
   * 两件事，不能因为来源已给半日市就把结构日一起吞掉。所以它是一条**独立的结构日规则**，
   * 不参与「来源已有半日市就跳过」那条去重（那条只作用于半日市标记本身）。
   */
  { id: 'market.black-friday', months: [11], anchor: { kind: 'nth-weekday', weekday: 4, nth: 4 }, dayOffset: 1, singleDateBasis: 'rule-derived' }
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
  /**
   * **同一个事件的身份**（架构师 2026-12-02）：同族几行共用它，是「同族标题 + 详情互链」的
   * 唯一依据。格式 `规则id:年-季度`；单点规则也必须有，不许留空（留空就只能靠空值猜）。
   */
  familyKey: string
  /** 相位：单点结构日写 `single`，多时点的写 announcement / execution / effective。 */
  phase: MarketStructurePhase
  /** 这一天在一天里的什么时候；**不由相位推出**。 */
  dayTiming: MarketStructureDayTiming
  /** 这个日期从哪来：有第一手官方出处才算 `official`，否则按规则推算。 */
  dateBasis: MarketStructureDateBasis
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

/**
 * 在**交易日**上挪 `tradingDays` 天（负数向前）。0 天原样返回当天——调用方用它表达
 * 「就是锚点那天」，不用另写分支。
 *
 * 为什么不用 `addDays`：第三个周五 + 1 个日历日是周六，而生效日是「之后第一个交易日」。
 * 跨假日时同理，`+1 日历日` 会落到不开市的那天。
 */
function shiftTradingDays(
  day: string, tradingDays: number, closures?: UsEquityTradingDayClosures
): string | undefined {
  if (tradingDays === 0) return day
  const step = tradingDays > 0 ? nextUsEquityTradingDay : previousUsEquityTradingDay
  let cursor: string | undefined = day
  for (let remaining = Math.abs(tradingDays); remaining > 0 && cursor !== undefined; remaining -= 1) {
    cursor = step(cursor, closures)
  }
  return cursor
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
      const familyKey = `${rule.id}:${year}-Q${Math.ceil(month / 3)}`
      const closure = input.closures
      /**
       * 多时点规则：从锚点（覆盖行优先）按**交易日**展开成同族几行。
       * 单日规则走下面那条老路径，行为不变（避免为了三个时点把半日市那类也改一遍）。
       */
      if (rule.timepoints !== undefined) {
        const anchorDay = effective
        const effectiveDay = shiftTradingDays(anchorDay, 1, closure)
        for (const point of rule.timepoints) {
          const origin = point.from === 'effective' ? effectiveDay : anchorDay
          const day = origin === undefined ? undefined : shiftTradingDays(origin, point.tradingDays ?? 0, closure)
          if (day === undefined || !inWindow(day)) continue
          days.push(Object.freeze({
            ruleId: rule.id, day, basis: override === undefined ? 'rule' : 'override',
            familyKey, phase: point.phase, dayTiming: point.dayTiming, dateBasis: point.dateBasis
          }))
        }
        if (override !== undefined && override.day !== ruleDay && inWindow(ruleDay)) {
          // 两端都留：规则算出来的那天照样返回一条，差异另记一条，只报不删。
          differences.push(Object.freeze({ ruleId: rule.id, year, rule: ruleDay, override: override.day }))
        }
        continue
      }
      if (!inWindow(effective)) continue
      // 半日市这类：生效日不是交易日就没有这一行（12-24 落在周末、感恩节次日被休市表划掉）。
      if (rule.tradingDayOnly === true && !isUsEquityTradingDay(effective, input.closures)) continue
      const singlePhase = Object.freeze({
        familyKey, phase: 'single' as const,
        dayTiming: rule.singleDayTiming ?? 'all-day' as const,
        dateBasis: rule.singleDateBasis ?? 'rule-derived' as const
      })
      if (override === undefined) {
        days.push(Object.freeze({ ruleId: rule.id, day: ruleDay, basis: 'rule', ...singlePhase }))
        continue
      }
      days.push(Object.freeze({ ruleId: rule.id, day: override.day, basis: 'override', ...singlePhase }))
      if (override.day !== ruleDay && inWindow(ruleDay)) {
        // 两端都留：规则算出来的那天照样是一条，差异另记一条，只报不删。
        days.push(Object.freeze({ ruleId: rule.id, day: ruleDay, basis: 'rule', ...singlePhase }))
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
