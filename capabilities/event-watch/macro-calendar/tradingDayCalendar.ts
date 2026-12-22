/**
 * Which day a closing observation belongs to, and when the next one is expected.
 *
 * The daily brief compares a reading with the *previous observation*, which is not the same thing
 * as "24 hours ago". The dollar, gold, the ten-year and the ETF flows only print on a US trading
 * day: on a weekend or a market holiday there is no new close to compare against, and the honest
 * baseline is the close of the last session that actually traded. This module owns that calendar.
 *
 * The rules are the NYSE's published observance rules, computed rather than tabulated so they do
 * not expire: weekends, New Year's Day, Martin Luther King Jr. Day, Washington's Birthday, Good
 * Friday, Memorial Day, Juneteenth, Independence Day, Labor Day, Thanksgiving and Christmas, with
 * a Saturday holiday observed on the preceding Friday and a Sunday holiday on the following
 * Monday. Special one-off closings (a national day of mourning) and **early closes** are not
 * modelled by the rules: the source table is the fact, the rules are the offline fallback
 * (`UsEquityTradingDayClosures`). A session that ended at 13:00 must not be treated as still open
 * at 14:00 -- that is what made a row missing its newest close look fresh.
 *
 * All day arithmetic is in UTC civil dates. The calendar's own time zone only decides when a US
 * cash session has finished for a real instant (`lastCompletedUsSession`); the day keys this
 * module compares are the UTC dates the sources stamp, never a local midnight shifted across a
 * time zone.
 */
export const tradingDayCalendarPolicy = Object.freeze({
  /** The exchange calendar the closing observations belong to. */
  timeZone: 'America/New_York',
  /** The regular US cash close, in local time. Early closes come from the closure table. */
  regularCloseHour: 16,
  calendarDatePattern: /^\d{4}-\d{2}-\d{2}$/,
  /** How far back a previous trading day is searched; no exchange closure is longer. */
  maximumLookbackDays: 10
})

export type UsEquityHolidayKey =
  | 'new-year'
  | 'martin-luther-king'
  | 'washington-birthday'
  | 'good-friday'
  | 'memorial-day'
  | 'juneteenth'
  | 'independence-day'
  | 'labor-day'
  | 'thanksgiving'
  | 'christmas'

const DAY_MS = 24 * 60 * 60 * 1_000

/** 形状与 `basis` 在 `usEquityTradingDayClosures`（读表与算日子两边都依赖它，彼此不依赖）。 */
export type { UsEquityTradingDayClosures } from './usEquityTradingDayClosures'
export { tradingDayBasis } from './usEquityTradingDayClosures'
import type { UsEquityTradingDayClosures } from './usEquityTradingDayClosures'

/** The holiday a US trading date is closed for, or `undefined` on a session day. */
export function usEquityHoliday(day: string): UsEquityHolidayKey | undefined {
  const instant = dayMs(day)
  if (instant === undefined) return undefined
  const weekday = new Date(instant).getUTCDay()
  if (weekday === 0 || weekday === 6) return undefined
  const year = new Date(instant).getUTCFullYear()
  // New Year's Day alone can be observed in the preceding December, so both neighbours count.
  for (const candidateYear of [year - 1, year, year + 1]) {
    const holiday = holidaysOf(candidateYear).find((entry) => entry.day === day)
    if (holiday) return holiday.key
  }
  return undefined
}

/**
 * Whether a US cash session traded on this civil date.
 *
 * `closures` hits first: a confirmed exchange closure is a fact, and the rules do not model the
 * special closings (a national day of mourning) that the table does. An early close is still a
 * trading day -- it belongs to `earlyClose`, not to `closed`.
 */
export function isUsEquityTradingDay(day: string, closures?: UsEquityTradingDayClosures): boolean {
  const instant = dayMs(day)
  if (instant === undefined) return false
  const weekday = new Date(instant).getUTCDay()
  if (weekday === 0 || weekday === 6) return false
  if (closures?.closed.has(day) === true) return false
  return usEquityHoliday(day) === undefined
}

/** The last trading day strictly before `day`; `undefined` only for an unreadable date. */
export function previousUsEquityTradingDay(day: string, closures?: UsEquityTradingDayClosures): string | undefined {
  const instant = dayMs(day)
  if (instant === undefined) return undefined
  for (let offset = 1; offset <= tradingDayCalendarPolicy.maximumLookbackDays; offset += 1) {
    const candidate = iso(instant - offset * DAY_MS)
    if (isUsEquityTradingDay(candidate, closures)) return candidate
  }
  return undefined
}

/** The next trading day strictly after `day`; `undefined` only for an unreadable date. */
export function nextUsEquityTradingDay(day: string, closures?: UsEquityTradingDayClosures): string | undefined {
  const instant = dayMs(day)
  if (instant === undefined) return undefined
  for (let offset = 1; offset <= tradingDayCalendarPolicy.maximumLookbackDays; offset += 1) {
    const candidate = iso(instant + offset * DAY_MS)
    if (isUsEquityTradingDay(candidate, closures)) return candidate
  }
  return undefined
}

/**
 * 这一串日期是不是**连续的交易日**：每一天都开市，且相邻两天之间没有漏掉本该开市的日子。
 *
 * 判据在日历这一层，不在规则里：窗口「按行数取」会跨过中间缺的一天，凑满三行还标「三天」——
 * 那是拿两个不相邻的读数冒充一个窗口。周末与节假日不是缺口（它们本来就没有会话），
 * 只有「本该开市却没有行」才算。空列表不算连续：没有东西可以称连续。
 */
export function areConsecutiveUsEquityTradingDays(
  days: readonly string[],
  closures?: UsEquityTradingDayClosures
): boolean {
  if (days.length === 0) return false
  for (const day of days) {
    if (!isUsEquityTradingDay(day, closures)) return false
  }
  for (let index = 1; index < days.length; index += 1) {
    if (previousUsEquityTradingDay(days[index]!, closures) !== days[index - 1]) return false
  }
  return true
}

/**
 * 一个月的每一天（`YYYY-MM` → `YYYY-MM-DD` 列表）。月末按日历算，不写死 30/31。
 */
export function monthDays(month: string): readonly string[] {
  const [year, monthNumber] = month.split('-').map(Number)
  if (!Number.isInteger(year) || !Number.isInteger(monthNumber) || monthNumber < 1 || monthNumber > 12) return []
  const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  return Array.from({ length: days }, (_, index) => `${month}-${String(index + 1).padStart(2, '0')}`)
}

/** 规则与表对同一天给出的两种答案。`rule: 'open'` + `table: 'closed'` 就是「规则漏了这次休市」。 */
export type TradingDayDeviation = Readonly<{
  day: string
  rule: 'open' | 'closed'
  table: 'open' | 'closed'
}>

/**
 * 「规则说开市、表说休市」的按月核对（R47 §6.3）：**只报不修**——表是事实，规则是近似。
 *
 * 两边的判据各自独立：`isUsEquityTradingDay(day)` 是不带表的规则，`isUsEquityTradingDay(day, closures)`
 * 是表优先的结果。反向（表把规则判的休市改回开市）在本数据模型里不会出现——表只做「加休市」，
 * 所以实际能报出来的只有「规则漏了一天」；类型仍留两侧，将来表若带上「改开市」不必改形状。
 */
export function tradingDayDifferences(
  month: string,
  closures: UsEquityTradingDayClosures
): readonly TradingDayDeviation[] {
  const deviations: TradingDayDeviation[] = []
  for (const day of monthDays(month)) {
    const ruleOpen = isUsEquityTradingDay(day)
    const tableOpen = isUsEquityTradingDay(day, closures)
    if (ruleOpen !== tableOpen) {
      deviations.push(Object.freeze({
        day, rule: ruleOpen ? 'open' as const : 'closed' as const, table: tableOpen ? 'open' as const : 'closed' as const
      }))
    }
  }
  return Object.freeze(deviations)
}

/**
 * Trading days in `(after, through]`.
 *
 * This is the distance between an observed session and the session the brief expects: zero means
 * the observation is the newest close that could exist, one means a single session is missing.
 * A value at or after `through` is zero rather than negative — an observation stamped later than
 * the expected session (an ETF row stamped when it was published) is not "ahead" of the calendar.
 */
export function tradingDaysBetween(after: string, through: string, closures?: UsEquityTradingDayClosures): number {
  const start = dayMs(after)
  const end = dayMs(through)
  if (start === undefined || end === undefined || end <= start) return 0
  let count = 0
  for (let instant = start + DAY_MS; instant <= end; instant += DAY_MS) {
    if (isUsEquityTradingDay(iso(instant), closures)) count += 1
  }
  return count
}

/**
 * The newest US cash session whose close is complete at `asOf`.
 *
 * The brief is generated at a morning hour, before the US session opens, so the answer is the
 * previous trading day — but reading the clock instead of assuming it keeps a late regeneration
 * from treating a session that has not closed as an expected observation.
 *
 * **When the session ended comes from the closure table** (R47 §6.2): a confirmed early close ends
 * at its own `close_local` (13:00 on the two half days of 2026), so 14:00 is after the close, not
 * before it. Without a table the regular 16:00 applies and `basis` says `'rule'` — the rules do not
 * know about early closes, and the old behaviour is the fallback rather than the truth.
 */
export function lastCompletedUsSession(asOf: string, closures?: UsEquityTradingDayClosures): string | undefined {
  const instant = Date.parse(asOf)
  if (!Number.isFinite(instant)) return undefined
  const local = easternParts(new Date(instant))
  if (local === undefined) {
    return previousUsEquityTradingDay(iso(instant), closures)
  }
  const today = isUsEquityTradingDay(local.date, closures)
  const closeMinutes = closeMinutesOf(local.date, closures)
  const minutesNow = local.hour * 60 + local.minute
  // A trading day whose close has passed is the answer; otherwise step back over the weekend and
  // any holiday to the last session that really finished.
  return today && minutesNow >= closeMinutes ? local.date : previousUsEquityTradingDay(local.date, closures)
}

/**
 * Sessions between the observation's own day and the session the brief expects at `asOf`.
 *
 * `undefined` means the calendar could not judge the observation (an unparseable instant or day);
 * the caller then keeps its own staleness rule rather than inventing a verdict.
 */
export function tradingSessionsBehind(
  observedAt: string,
  asOf: string,
  closures?: UsEquityTradingDayClosures
): number | undefined {
  const observedDay = observedAt.slice(0, 10)
  if (!tradingDayCalendarPolicy.calendarDatePattern.test(observedDay)) return undefined
  const expected = lastCompletedUsSession(asOf, closures)
  if (expected === undefined) return undefined
  return tradingDaysBetween(observedDay, expected, closures)
}

/**
 * 收盘时刻：源给的就用源的（`13:00`），否则常规 16:00。**唯一一处**——调用点不许自己写时刻。
 */
function closeMinutesOf(day: string, closures: UsEquityTradingDayClosures | undefined): number {
  const early = closures?.earlyClose.get(day)
  if (early !== undefined) {
    const [hour, minute] = early.split(':').map(Number)
    if (Number.isInteger(hour) && Number.isInteger(minute)) return hour * 60 + minute
  }
  return tradingDayCalendarPolicy.regularCloseHour * 60
}

function dayMs(day: string): number | undefined {
  if (!tradingDayCalendarPolicy.calendarDatePattern.test(day)) return undefined
  const [year, month, date] = day.split('-').map(Number)
  const instant = Date.UTC(year, month - 1, date)
  return iso(instant) === day ? instant : undefined
}

function iso(instant: number): string {
  return new Date(instant).toISOString().slice(0, 10)
}

type EasternParts = Readonly<{ date: string; hour: number; minute: number }>

/**
 * 某个瞬时落在**交易所当地**的哪一天（`YYYY-MM-DD`）。
 *
 * 页头那句「今天开不开市」必须用它判，不能用读者时区的今天：北京周六早上可能还是美东周五，
 * 按读者时区判会把周五判成周六，读者读到一句当天不成立的话。解析不出来就返回 undefined，
 * 调用方据此不印（宁可不印，不许编一个日子）。
 */
export function usEquityCalendarDay(instant: string): string | undefined {
  const at = Date.parse(instant)
  if (!Number.isFinite(at)) return undefined
  return easternParts(new Date(at))?.date
}

function easternParts(instant: Date): EasternParts | undefined {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tradingDayCalendarPolicy.timeZone,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(instant)
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
    const date = `${value('year')}-${value('month')}-${value('day')}`
    if (!tradingDayCalendarPolicy.calendarDatePattern.test(date)) return undefined
    return Object.freeze({ date, hour: Number(value('hour')), minute: Number(value('minute')) })
  } catch {
    return undefined
  }
}

/** Every closure of one calendar year, already shifted to the weekday it is observed on. */
function holidaysOf(year: number): readonly Readonly<{ day: string; key: UsEquityHolidayKey }>[] {
  return Object.freeze([
    entry(observedFixed(year, 1, 1), 'new-year'),
    entry(nthWeekday(year, 1, 1, 3), 'martin-luther-king'),
    entry(nthWeekday(year, 2, 1, 3), 'washington-birthday'),
    entry(iso(easterSunday(year) - 2 * DAY_MS), 'good-friday'),
    entry(lastWeekday(year, 5, 1), 'memorial-day'),
    entry(observedFixed(year, 6, 19), 'juneteenth'),
    entry(observedFixed(year, 7, 4), 'independence-day'),
    entry(nthWeekday(year, 9, 1, 1), 'labor-day'),
    entry(nthWeekday(year, 11, 4, 4), 'thanksgiving'),
    entry(observedFixed(year, 12, 25), 'christmas')
  ])
}

function entry(day: string, key: UsEquityHolidayKey): Readonly<{ day: string; key: UsEquityHolidayKey }> {
  return Object.freeze({ day, key })
}

/** A fixed-date closure, observed on the nearest weekday. */
function observedFixed(year: number, month: number, date: number): string {
  const instant = Date.UTC(year, month - 1, date)
  const weekday = new Date(instant).getUTCDay()
  if (weekday === 6) return iso(instant - DAY_MS)
  if (weekday === 0) return iso(instant + DAY_MS)
  return iso(instant)
}

/** `n`th `weekday` (0 = Sunday) of a month, in UTC civil days. */
function nthWeekday(year: number, month: number, weekday: number, nth: number): string {
  const first = Date.UTC(year, month - 1, 1)
  const offset = (weekday - new Date(first).getUTCDay() + 7) % 7
  return iso(first + (offset + (nth - 1) * 7) * DAY_MS)
}

function lastWeekday(year: number, month: number, weekday: number): string {
  const last = Date.UTC(year, month, 0)
  const offset = (new Date(last).getUTCDay() - weekday + 7) % 7
  return iso(last - offset * DAY_MS)
}

/** Easter Sunday, Gregorian calendar (anonymous computus). */
function easterSunday(year: number): number {
  const a = year % 19
  const b = Math.floor(year / 100)
  const c = year % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31)
  const date = ((h + l - 7 * m + 114) % 31) + 1
  return Date.UTC(year, month - 1, date)
}
