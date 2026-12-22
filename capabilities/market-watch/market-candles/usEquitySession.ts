import { isUsEquityTradingDay, type UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'

/**
 * 美股交易时段判读（纯函数，一处判定）。
 *
 * 窗口按交易所当地时间 America/New_York：
 * - 盘前 04:00–09:30
 * - 盘中 09:30–收盘（常规 16:00；半日市用日历表给的收盘时刻）
 * - 盘后 收盘–收盘后 4 小时（常规 16:00–20:00；半日市 13:00–17:00）
 * - 其余 `closed`（过夜档）；周末与假日是 `closed-holiday`
 *
 * 日历只读 event-watch 的 `isUsEquityTradingDay` 与 closures，不另写假日表。
 * 读不到日历（时刻/时区解析失败、读表抛错）或半日市给了早收日却没给可用时刻 → `unknown`：
 * 不许把它当开市，也不许当休市。延后开市日没有开市时刻时，09:30 到收盘之间也标 `unknown`。
 */
export type UsEquitySession =
  | 'pre-market'
  | 'regular'
  | 'after-hours'
  | 'closed'
  | 'closed-holiday'
  | 'unknown'

export type UsEquityClosureKind = 'weekend' | 'holiday' | 'overnight'

export type UsEquitySessionReading = Readonly<{
  session: UsEquitySession
  closureKind?: UsEquityClosureKind
  earlyClose?: boolean
  calendarBasis: 'source' | 'rule'
  sessionDate?: string
}>

export type UsEquitySessionDeps = Readonly<{
  closures?: UsEquityTradingDayClosures
  /** 读表入口：可以抛；抛了当场 unknown，不退回规则。 */
  readClosures?: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
}>

const NEW_YORK = 'America/New_York'
const PRE_OPEN_MINUTE = 4 * 60
const REGULAR_OPEN_MINUTE = 9 * 60 + 30
const REGULAR_CLOSE_MINUTE = 16 * 60
const AFTER_HOURS_LENGTH = 4 * 60

const UNKNOWN: UsEquitySessionReading = Object.freeze({ session: 'unknown' as const, calendarBasis: 'rule' as const })

const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: NEW_YORK,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23'
})

type NewYorkClock = Readonly<{ date: string; weekday: number; minuteOfDay: number }>

function newYorkClock(atMs: number): NewYorkClock | undefined {
  if (!Number.isSafeInteger(atMs) || atMs < 0) return undefined
  try {
    const parts = formatter.formatToParts(new Date(atMs))
    const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? ''
    const date = `${value('year')}-${value('month')}-${value('day')}`
    const hour = Number(value('hour'))
    const minute = Number(value('minute'))
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(hour) || !Number.isInteger(minute)) return undefined
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
    return { date, weekday, minuteOfDay: hour * 60 + minute }
  } catch {
    return undefined
  }
}

function closureKindOf(clock: NewYorkClock, closures: UsEquityTradingDayClosures | undefined): UsEquityClosureKind {
  if (clock.weekday === 0 || clock.weekday === 6) return 'weekend'
  if (closures?.closed?.has(clock.date) === true) return 'holiday'
  return 'holiday'
}

function closeMinuteOf(
  day: string,
  closures: UsEquityTradingDayClosures | undefined
): Readonly<{ minute: number; earlyClose: boolean }> | 'invalid' {
  const early = closures?.earlyClose?.get(day)
  if (early === undefined) return { minute: REGULAR_CLOSE_MINUTE, earlyClose: false }
  const match = /^(\d{2}):(\d{2})$/.exec(early)
  if (!match) return 'invalid'
  const hour = Number(match[1])
  const minute = Number(match[2])
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) return 'invalid'
  return { minute: hour * 60 + minute, earlyClose: true }
}

export function usEquitySessionAt(atMs: number, deps: UsEquitySessionDeps = {}): UsEquitySessionReading {
  const clock = newYorkClock(atMs)
  if (clock === undefined) return UNKNOWN
  let closures = deps.closures
  if (deps.readClosures !== undefined) {
    const year = Number(clock.date.slice(0, 4))
    try {
      closures = deps.readClosures([year])
    } catch {
      return UNKNOWN
    }
  }
  const basis = closures === undefined ? 'rule' : 'source'
  const base = (reading: Omit<UsEquitySessionReading, 'calendarBasis' | 'sessionDate'>): UsEquitySessionReading =>
    Object.freeze({ ...reading, calendarBasis: basis, sessionDate: clock.date })

  const tradingDay = isUsEquityTradingDay(clock.date, closures)
  if (!tradingDay) {
    return base({
      session: 'closed-holiday',
      closureKind: closureKindOf(clock, closures),
      earlyClose: false
    })
  }

  const close = closeMinuteOf(clock.date, closures)
  if (close === 'invalid') return Object.freeze({ ...UNKNOWN, sessionDate: clock.date })
  const minute = clock.minuteOfDay

  if (minute < PRE_OPEN_MINUTE) return base({ session: 'closed', closureKind: 'overnight', earlyClose: close.earlyClose })
  if (closures?.lateOpen?.has(clock.date) === true && minute >= REGULAR_OPEN_MINUTE && minute < close.minute) {
    return Object.freeze({ ...UNKNOWN, sessionDate: clock.date })
  }
  if (minute < REGULAR_OPEN_MINUTE) return base({ session: 'pre-market', earlyClose: close.earlyClose })
  if (minute < close.minute) return base({ session: 'regular', earlyClose: close.earlyClose })
  if (minute < close.minute + AFTER_HOURS_LENGTH) {
    return base({ session: 'after-hours', earlyClose: close.earlyClose })
  }
  return base({ session: 'closed', closureKind: 'overnight', earlyClose: close.earlyClose })
}

/** 用日历日与收盘时刻判断某个时刻是否仍在三段交易时钟内（live 只在交易时钟内声明）。 */
export function isActiveUsEquitySession(session: UsEquitySession): boolean {
  return session === 'pre-market' || session === 'regular' || session === 'after-hours'
}
