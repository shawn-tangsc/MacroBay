import { describe, expect, it } from 'vitest'

import {
  isUsEquityTradingDay,
  lastCompletedUsSession,
  nextUsEquityTradingDay,
  previousUsEquityTradingDay,
  tradingDayBasis,
  tradingDaysBetween,
  tradingSessionsBehind,
  usEquityHoliday
} from './tradingDayCalendar'

describe('US equity trading day calendar', () => {
  it('closes on weekends and names the holidays it observes', () => {
    expect(isUsEquityTradingDay('2026-10-31')).toBe(false) // Saturday
    expect(isUsEquityTradingDay('2026-11-01')).toBe(false) // Sunday
    expect(isUsEquityTradingDay('2026-10-30')).toBe(true) // Friday
    expect(usEquityHoliday('2026-01-19')).toBe('martin-luther-king')
    expect(usEquityHoliday('2026-04-03')).toBe('good-friday')
    expect(usEquityHoliday('2026-11-26')).toBe('thanksgiving')
    expect(usEquityHoliday('2026-12-25')).toBe('christmas')
    expect(usEquityHoliday('2026-07-03')).toBe('independence-day') // July 4 falls on a Saturday
    expect(usEquityHoliday('2026-10-30')).toBeUndefined()
  })

  it('shifts a fixed-date holiday off the weekend to the observed weekday', () => {
    // 2022-01-01 was a Saturday: the exchange closed on Friday 2021-12-31.
    expect(usEquityHoliday('2021-12-31')).toBe('new-year')
    // 2022-12-25 was a Sunday: the exchange closed on Monday 2022-12-26.
    expect(usEquityHoliday('2022-12-26')).toBe('christmas')
  })

  it('walks back over a weekend and a holiday to the last session', () => {
    expect(previousUsEquityTradingDay('2026-11-01')).toBe('2026-10-30') // Sunday -> Friday
    expect(previousUsEquityTradingDay('2026-11-02')).toBe('2026-10-30')
    // Thanksgiving Thursday closes the exchange; the shortened Friday after it still trades.
    expect(previousUsEquityTradingDay('2026-11-27')).toBe('2026-11-25')
    expect(nextUsEquityTradingDay('2026-11-25')).toBe('2026-11-27')
    expect(nextUsEquityTradingDay('2026-11-27')).toBe('2026-11-30')
  })

  it('counts trading days rather than calendar days between two sessions', () => {
    expect(tradingDaysBetween('2026-10-30', '2026-11-02')).toBe(1) // Friday -> Monday
    expect(tradingDaysBetween('2026-10-30', '2026-11-03')).toBe(2)
    expect(tradingDaysBetween('2026-11-25', '2026-11-30')).toBe(2) // over Thanksgiving
    expect(tradingDaysBetween('2026-11-02', '2026-10-30')).toBe(0)
  })

  it('knows which session has closed at a brief generation instant', () => {
    // 2026-11-02T00:30Z is Sunday 19:30 in New York: Friday's close is the newest one.
    expect(lastCompletedUsSession('2026-11-02T00:30:00.000Z')).toBe('2026-10-30')
    // 2026-11-02T22:00Z is Monday 17:00 in New York: Monday's close has just finished.
    expect(lastCompletedUsSession('2026-11-02T22:00:00.000Z')).toBe('2026-11-02')
    // A holiday Monday is still Sunday's answer, one session earlier.
    expect(lastCompletedUsSession('2026-01-19T23:00:00.000Z')).toBe('2026-01-16')
  })

  it('measures how many sessions an observation is behind the expected one', () => {
    expect(tradingSessionsBehind('2026-10-30T00:00:00.000Z', '2026-11-02T00:30:00.000Z')).toBe(0)
    expect(tradingSessionsBehind('2026-10-29T00:00:00.000Z', '2026-11-02T00:30:00.000Z')).toBe(1)
    expect(tradingSessionsBehind('2026-10-30T00:00:00.000Z', '2026-11-06T00:30:00.000Z')).toBe(4)
    // An unreadable instant is unknown, not "one session behind".
    expect(tradingSessionsBehind('not-a-day', '2026-11-02T00:30:00.000Z')).toBeUndefined()
    expect(tradingSessionsBehind('2026-10-30T00:00:00.000Z', 'not-an-instant')).toBeUndefined()
  })
})

/**
 * R47 §6.2：**早收日已经从 13:00 收盘了**，不能说它还没收盘。
 *
 * 架构师给的那条红证（原文数字）：asOf `2026-11-27T19:00:00.000Z`（14:00 EST）、
 * observed `2026-11-25` → 修前 0（把 11-27 当成还没收盘）、修后 1（11-26 休市、11-27 已收盘，
 * 缺的正是 11-27 那一场）；把该行 `close_local` 改回 `16:00` → 回到 0。
 */
describe('early closes (R47 §6.2)', () => {
  const closures = Object.freeze({
    closed: new Set(['2026-11-26']),
    earlyClose: new Map([['2026-11-27', '13:00'], ['2026-12-24', '13:00']])
  })

  it('counts the half day as closed once its own 13:00 close has passed', () => {
    const asOf = '2026-11-27T19:00:00.000Z' // 14:00 EST
    expect(tradingSessionsBehind('2026-11-25T00:00:00.000Z', asOf)).toBe(0)
    expect(tradingSessionsBehind('2026-11-25T00:00:00.000Z', asOf, closures)).toBe(1)
  })

  it('goes back to 0 when the table says 16:00 — the close time is what decides, not the day alone', () => {
    const asOf = '2026-11-27T19:00:00.000Z'
    const asIfRegular = Object.freeze({ closed: new Set(['2026-11-26']), earlyClose: new Map([['2026-11-27', '16:00']]) })
    expect(tradingSessionsBehind('2026-11-25T00:00:00.000Z', asOf, asIfRegular)).toBe(0)
  })

  it('knows the early close is a trading day, and the confirmed closure is not', () => {
    expect(isUsEquityTradingDay('2026-11-27', closures)).toBe(true)
    expect(isUsEquityTradingDay('2026-11-26', closures)).toBe(false)
    expect(previousUsEquityTradingDay('2026-11-27', closures)).toBe('2026-11-25')
    // 规则不认识的特殊休市（国葬形态）由表来认。
    const mourning = Object.freeze({ closed: new Set(['2026-11-18']), earlyClose: new Map() })
    expect(isUsEquityTradingDay('2026-11-18')).toBe(true)
    expect(isUsEquityTradingDay('2026-11-18', mourning)).toBe(false)
    expect(tradingDaysBetween('2026-11-17', '2026-11-19', mourning)).toBe(1)
    expect(tradingDaysBetween('2026-11-17', '2026-11-19')).toBe(2)
  })

  it('says which basis it used instead of passing the fallback off as fact', () => {
    expect(tradingDayBasis(closures)).toBe('source')
    expect(tradingDayBasis(undefined)).toBe('rule')
  })
})
