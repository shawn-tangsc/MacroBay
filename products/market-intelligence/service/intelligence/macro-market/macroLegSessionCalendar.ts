/**
 * 「这条腿此刻开着还是关着」的解析器：把 `macroLegSessionRules` 的场次数据变成三态答案，交给
 * 判读侧注入（`crossAssetLegSession.ts` 的 `CrossAssetLegSessionOf`）。
 *
 * 三态（架构师 2026-12-13 签字，Chief 2026-12-13 钉死）：
 *
 * - `open`：场次说此刻开市；
 * - `closed`：场次说此刻休市，带**最后收盘时刻**与**重开时刻**（都由场次算出来，读侧不许自己重算）；
 * - `unknown`：证不了。该腿没有场次数据、时区不认、交易日表读不出来、或那个时刻的盘口口径没核对过
 *   （假日盘前盘后、半日市提前收盘）。消费方拿到它就退回旧行为（`stale` / `legs-missing`）。
 *
 * `unknown` 不许当 `open`（那正是这次把休市洗成缺数据的错法），也不许当 `closed`（反方向的同型
 * bug：真断供被洗成休市）。两个方向都会错，而错判闭市更隐蔽：它看起来一切正常。
 *
 * 两个口径在这里定死：
 *
 * 1. **只读场次，不看年龄**。这条腿的读数有多旧不参与判断——「本该更新却没更新」是 `stale`，
 *    「本来就没有新成交」是这里。两个判据各算各的才会同时蹦出来，所以休市/开市在这里一次判完，
 *    消费方按「休市优先于偏旧」落值。
 * 2. **假日跟随 `tradingDayCalendar`**，不另开假日表。交易日表没给（`closures` 为 undefined）时
 *    按那个模块自己的规则兜底（它把这种结果标成 basis `'rule'`，是近似不是源给的事实）；读表
 *    抛错（库打不开、表坏了）才是 `unknown`。
 */
import { isUsEquityTradingDay } from '../macro-calendar/tradingDayCalendar'
import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'
import { macroLegSessionRules, type LegSessionRule, type LegSessionWeekday } from './macroLegSessionRules'

export type MacroLegSession =
  | Readonly<{ state: 'open' }>
  | Readonly<{ state: 'closed'; closedAt: string; reopensAt: string }>
  | Readonly<{ state: 'unknown' }>

/** 与 `cross-asset/crossAssetLegSession.ts` 的注入签名结构一致，装配处直接赋值即可（不引类型）。 */
export type MacroLegSessionOf = (leg: LegSessionRule['leg'], atMs: number) => MacroLegSession

export type MacroLegSessionDeps = Readonly<{
  /** 默认 `macroLegSessionRules`；用例里可注入坏形状（未知时区等）。 */
  rules?: readonly LegSessionRule[]
  /** 交易日表。不给就按 `tradingDayCalendar` 的规则兜底。 */
  closures?: UsEquityTradingDayClosures
  /** 读表入口：可以抛，抛了当场 `unknown`——「读不到」不许被当成休市。 */
  readClosures?: () => UsEquityTradingDayClosures | undefined
}>

const OPEN: MacroLegSession = Object.freeze({ state: 'open' as const })
const UNKNOWN: MacroLegSession = Object.freeze({ state: 'unknown' as const })
const MINUTES_PER_DAY = 24 * 60
const DAY_MS = 24 * 60 * 60 * 1_000
/** 前后各看这么多天。最长的闭市是圣诞节撞周末再碰元旦，四天；七天足够，且不许无限前进。 */
const MAX_LOOKAROUND_DAYS = 7
const CALENDAR_DATE = /^\d{4}-\d{2}-\d{2}$/

type Openness = 'open' | 'closed' | 'unknown'
type SessionInterval = Readonly<{ startMs: number; endMs: number; openness: Openness }>
type LocalClock = Readonly<{ date: string; weekday: LegSessionWeekday; minuteOfDay: number }>

/** 一个时区一个 formatter：`Intl.DateTimeFormat` 构造比分时便宜得多，而快照会反复问。 */
const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterOf(timeZone: string): Intl.DateTimeFormat | undefined {
  const cached = formatters.get(timeZone)
  if (cached !== undefined) return cached
  try {
    const created = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    })
    formatters.set(timeZone, created)
    return created
  } catch {
    // 时区数据库里没有这个名字：调用方据此 `unknown`。
    return undefined
  }
}

/** 某个瞬时在 venue 墙钟上的样子；读不出来（坏时刻 / 不认的时区）返回 undefined。 */
function localClockOf(atMs: number, timeZone: string): LocalClock | undefined {
  if (!Number.isSafeInteger(atMs) || atMs < 0) return undefined
  const formatter = formatterOf(timeZone)
  if (formatter === undefined) return undefined
  try {
    const parts = formatter.formatToParts(new Date(atMs))
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find(part => part.type === type)?.value ?? ''
    const date = `${value('year')}-${value('month')}-${value('day')}`
    const hour = Number(value('hour'))
    const minute = Number(value('minute'))
    if (!CALENDAR_DATE.test(date) || !Number.isInteger(hour) || !Number.isInteger(minute)) return undefined
    const weekday = weekdayOf(date)
    if (weekday === undefined) return undefined
    return Object.freeze({ date, weekday, minuteOfDay: hour * 60 + minute })
  } catch {
    return undefined
  }
}

/** 一个当地日历日 00:00 的 UTC 毫秒数（只用来做日历日加减与比较，不是时区转换）。 */
function dayMs(date: string): number | undefined {
  if (!CALENDAR_DATE.test(date)) return undefined
  const [year, month, day] = date.split('-').map(Number)
  const instant = Date.UTC(year, month - 1, day)
  return new Date(instant).toISOString().slice(0, 10) === date ? instant : undefined
}

function weekdayOf(date: string): LegSessionWeekday | undefined {
  const instant = dayMs(date)
  if (instant === undefined) return undefined
  return new Date(instant).getUTCDay() as LegSessionWeekday
}

function shiftDate(date: string, days: number): string | undefined {
  const instant = dayMs(date)
  if (instant === undefined) return undefined
  return new Date(instant + days * DAY_MS).toISOString().slice(0, 10)
}

/**
 * venue 当地某天的第 `minute` 分钟对应的瞬时。
 *
 * 换算走时区数据库，不维护偏移：先把它当 UTC 猜一个瞬时，读回那个瞬时在 venue 的样子，按差修正，
 * 最多三轮。夏令时空洞里不存在的当地时刻（美国是 02:00–03:00）会修正不回去，返回 undefined →
 * 调用方 `unknown`，不猜。场次边界（00:00 / 17:00 / 18:00）都不落在空洞里，但这是对任意数据的保证。
 */
function instantOfLocalMinute(date: string, minute: number, timeZone: string): number | undefined {
  const base = dayMs(date)
  if (base === undefined || !Number.isInteger(minute) || minute < 0 || minute > MINUTES_PER_DAY) return undefined
  const target = base + minute * 60_000
  let guess = target
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const clock = localClockOf(guess, timeZone)
    if (clock === undefined) return undefined
    const observedDay = dayMs(clock.date)
    if (observedDay === undefined) return undefined
    const drift = observedDay + clock.minuteOfDay * 60_000 - target
    if (drift === 0) return guess
    guess -= drift
  }
  return undefined
}

/** 半日市在交易所当地几点收盘（`HH:MM`）；没给或写得不对返回 undefined。 */
function earlyCloseMinuteOf(date: string, closures: UsEquityTradingDayClosures | undefined): number | undefined {
  const value = closures?.earlyClose.get(date)
  if (value === undefined) return undefined
  const [hour, minute] = value.split(':').map(Number)
  if (!Number.isInteger(hour) || !Number.isInteger(minute)) return undefined
  return hour * 60 + minute
}

/**
 * 这一天开场（以及场地是否营业）。
 *
 * - 周六没有窗口，轮不到这里；
 * - 周日傍晚那一场是**下一个交易日**的开场。下一个工作日若是休假，现货与期货的假日盘前口径并不
 *   一样（CME 有些假日整日不开，有些只休午后），这不在本轮能证到的范围里 → `unknown`。
 * - **假日的前一个工作日**同样是假日盘：交易所通常提前到午后就收，收在几点各家各产品不同，交易日
 *   表里只有现金市场那份早收时刻。这一段证不了 → 整天 `unknown`，退回旧行为。宁可少判一次，
 *   不许在盘已经关了以后还报「开市」——那会让停更的读数被当成新鲜读数参与判读。
 * - 其余工作日按交易日表：休市日整天不开；
 * - 表读不出来（`closures` 为 undefined）时按 `tradingDayCalendar` 自己的规则兜底，那是该模块
 *   写明的离线近似，不是这里的猜测。
 */
function dayOpenness(date: string, weekday: LegSessionWeekday, closures: UsEquityTradingDayClosures | undefined): Openness {
  const next = shiftDate(date, 1)
  if (next === undefined) return 'unknown'
  const nextWeekday = weekdayOf(next)
  if (nextWeekday === undefined) return 'unknown'
  const nextIsWeekday = nextWeekday >= 1 && nextWeekday <= 5
  if (weekday === 0) return nextIsWeekday && isUsEquityTradingDay(next, closures) ? 'open' : 'unknown'
  if (nextIsWeekday && !isUsEquityTradingDay(next, closures)) return 'unknown'
  return isUsEquityTradingDay(date, closures) ? 'open' : 'closed'
}

/**
 * 一次查询要用到的开市区间（前后各 `MAX_LOOKAROUND_DAYS` 天）。
 *
 * 每个窗口先按场次判开/关，再看半日市：交易所早收（现金市场的 13:00）之后本产品这两条 24/5 腿
 * 各自几点收没有核对过，所以早收时刻之后的半段给 `unknown`；早收之前的半段照常 `open`。
 */
function sessionIntervalsOf(
  rule: LegSessionRule,
  atMs: number,
  closures: UsEquityTradingDayClosures | undefined
): readonly SessionInterval[] | undefined {
  const center = localClockOf(atMs, rule.timezone)
  if (center === undefined) return undefined
  const intervals: SessionInterval[] = []
  for (let offset = -MAX_LOOKAROUND_DAYS; offset <= MAX_LOOKAROUND_DAYS; offset += 1) {
    const date = shiftDate(center.date, offset)
    if (date === undefined) return undefined
    const weekday = weekdayOf(date)
    if (weekday === undefined) return undefined
    const windows = rule.weeklyWindows.filter(entry => entry.weekday === weekday)
    if (windows.length === 0) continue
    const openness = dayOpenness(date, weekday, closures)
    const earlyClose = earlyCloseMinuteOf(date, closures)
    const nextDate = shiftDate(date, 1)
    if (nextDate === undefined) return undefined
    for (const window of windows) {
      const startMs = instantOfLocalMinute(date, window.startMinute, rule.timezone)
      const endMs = window.endMinute === MINUTES_PER_DAY
        ? instantOfLocalMinute(nextDate, 0, rule.timezone)
        : instantOfLocalMinute(date, window.endMinute, rule.timezone)
      if (startMs === undefined || endMs === undefined || endMs <= startMs) return undefined
      if (openness !== 'open' || earlyClose === undefined) {
        intervals.push(Object.freeze({ startMs, endMs, openness }))
        continue
      }
      if (window.startMinute >= earlyClose) {
        intervals.push(Object.freeze({ startMs, endMs, openness: 'unknown' as const }))
        continue
      }
      if (earlyClose >= window.endMinute) {
        intervals.push(Object.freeze({ startMs, endMs, openness: 'open' as const }))
        continue
      }
      const splitMs = instantOfLocalMinute(date, earlyClose, rule.timezone)
      if (splitMs === undefined) return undefined
      intervals.push(Object.freeze({ startMs, endMs: splitMs, openness: 'open' as const }))
      intervals.push(Object.freeze({ startMs: splitMs, endMs, openness: 'unknown' as const }))
    }
  }
  return Object.freeze(intervals.sort((left, right) => left.startMs - right.startMs))
}

type ClosuresRead = Readonly<{ kind: 'available'; closures: UsEquityTradingDayClosures | undefined }> | Readonly<{ kind: 'unreadable' }>

function closuresOf(deps: MacroLegSessionDeps): ClosuresRead {
  if (deps.readClosures === undefined) return { kind: 'available', closures: deps.closures }
  try {
    return { kind: 'available', closures: deps.readClosures() ?? deps.closures }
  } catch {
    return { kind: 'unreadable' }
  }
}

/**
 * 这一条腿在 `atMs` 那一刻的场次。
 *
 * 时刻拿不到、腿没有规则、时区不认、区间算不出来、闭市前后夹着一段证不了的时间——一律 `unknown`，
 * 一个都不许拿默认值顶上。代价是那些时刻退回旧行为（可能又判不出），这是有意的：宁可少判一次，
 * 不许把断供写成休市。
 */
export function legSessionAt(leg: LegSessionRule['leg'], atMs: number, deps: MacroLegSessionDeps = {}): MacroLegSession {
  const rule = (deps.rules ?? macroLegSessionRules).find(entry => entry.leg === leg)
  if (rule === undefined) return UNKNOWN
  if (!Number.isSafeInteger(atMs) || atMs < 0) return UNKNOWN
  const closures = closuresOf(deps)
  if (closures.kind === 'unreadable') return UNKNOWN
  const intervals = sessionIntervalsOf(rule, atMs, closures.closures)
  if (intervals === undefined) return UNKNOWN
  const current = intervals.find(interval => interval.startMs <= atMs && atMs < interval.endMs)
  if (current?.openness === 'open') return OPEN
  if (current?.openness === 'unknown') return UNKNOWN
  let closedAtMs: number | undefined
  for (let index = intervals.length - 1; index >= 0; index -= 1) {
    const interval = intervals[index]!
    if (interval.endMs > atMs) continue
    // 上一个开场之前若隔着一段证不了的时段，那个「最后收盘」就不能说了。
    if (interval.openness === 'unknown') return UNKNOWN
    if (interval.openness === 'open') { closedAtMs = interval.endMs; break }
  }
  let reopensAtMs: number | undefined
  for (const interval of intervals) {
    if (interval.startMs <= atMs) continue
    if (interval.openness === 'unknown') return UNKNOWN
    if (interval.openness === 'open') { reopensAtMs = interval.startMs; break }
  }
  if (closedAtMs === undefined || reopensAtMs === undefined || reopensAtMs <= closedAtMs) return UNKNOWN
  return Object.freeze({
    state: 'closed' as const,
    closedAt: new Date(closedAtMs).toISOString(),
    reopensAt: new Date(reopensAtMs).toISOString()
  })
}

/** 注入用的工厂：装配处拿到的是 `(leg, atMs) => session`，判读侧不需要知道场次表长什么样。 */
export function createMacroLegSessionOf(deps: MacroLegSessionDeps = {}): MacroLegSessionOf {
  return (leg, atMs) => legSessionAt(leg, atMs, deps)
}
