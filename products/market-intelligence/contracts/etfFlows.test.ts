import { describe, expect, it } from 'vitest'

import { computeEtfCumulativeFlow, etfFlowAnomalyPolicy, etfFlowPolicy, isEtfFlowSignalOutletOpen, latestCompleteWindow } from './etfFlows'
import { isUsEquityTradingDay } from '../service/intelligence/macro-calendar/tradingDayCalendar'

/** The two windows the panel and the analysis snapshot read. */
const WINDOWS = etfFlowPolicy.cumulativeWindows
/** The one window the anomaly rule judges. */
const SIGNAL = [etfFlowAnomalyPolicy.windowDays]

describe('ETF cumulative flow', () => {
  it('sums the latest N trading rows for a complete 20-day window', () => {
    expect(computeEtfCumulativeFlow(rows(Array.from({ length: 20 }, (_, index) => index + 1)), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 90, complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: 210, complete: true }
    ])
  })

  it('marks a 20-day window incomplete when the source supplies only 12 days', () => {
    expect(computeEtfCumulativeFlow(rows(Array.from({ length: 12 }, (_, index) => index + 1)), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 50, complete: true },
      { windowDays: 20, coveredDays: 12, netFlowUsd: 78, complete: false }
    ])
  })

  it('treats exactly five rows as a complete five-day window and an incomplete 20-day window', () => {
    expect(computeEtfCumulativeFlow(rows([10, -4, 0, 3, -2]), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 7, complete: true },
      { windowDays: 20, coveredDays: 5, netFlowUsd: 7, complete: false }
    ])
  })

  it('counts zero-flow rows as coverage and sums them as zero', () => {
    const values = Array.from({ length: 20 }, (_, index) => index >= 18 ? 0 : 1)
    expect(computeEtfCumulativeFlow(rows(values), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 3, complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: 18, complete: true }
    ])
  })

  it('keeps an all-negative window negative', () => {
    expect(computeEtfCumulativeFlow(rows(Array.from({ length: 20 }, () => -1.5)), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: -7.5, complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: -30, complete: true }
    ])
  })

  it('normalizes out-of-order rows by tradingDate without mutating the input', () => {
    const input = rows(Array.from({ length: 20 }, (_, index) => index + 1))
    const shuffled = [...input].reverse()
    const before = shuffled.map((row) => row.tradingDate)

    expect(computeEtfCumulativeFlow(shuffled, WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 90, complete: true },
      { windowDays: 20, coveredDays: 20, netFlowUsd: 210, complete: true }
    ])
    expect(shuffled.map((row) => row.tradingDate)).toEqual(before)
  })

  it('counts trading rows across weekend gaps instead of calendar days', () => {
    // 2026-07-03 是独立日观察日、07-04/05 是周末：闭市不是缺口。
    const tradingDates = ['2026-07-01', '2026-07-02', '2026-07-06', '2026-07-07', '2026-07-08']
    const gapRows = tradingDates.map((tradingDate, index) => ({ tradingDate, netFlowUsd: index + 1 }))
    expect(computeEtfCumulativeFlow(gapRows, WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 15, complete: true },
      { windowDays: 20, coveredDays: 5, netFlowUsd: 15, complete: false }
    ])
  })

  it('refuses to call a window complete when a session in the middle is missing', () => {
    // 20 行里抽掉第 15 行：最新的 5 天仍连续（complete 5 天），20 天这一档从缺口处断，
    // coveredDays 只数缺口之后的那一截。
    const full = rows(Array.from({ length: 20 }, (_, index) => index + 1))
    const withGap = full.filter((_, index) => index !== 14)
    expect(computeEtfCumulativeFlow(withGap, WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 5, netFlowUsd: 90, complete: true },
      // 20 天这一档仍带着求和（19 行的和），但 `complete: false` 就是「不许印出来」的判据。
      { windowDays: 20, coveredDays: 5, netFlowUsd: 195, complete: false }
    ])
  })

  it('rejects duplicate trading dates instead of merging revisions', () => {
    expect(computeEtfCumulativeFlow([
      { tradingDate: '2026-07-01', netFlowUsd: 1 },
      { tradingDate: '2026-07-02', netFlowUsd: 2 },
      { tradingDate: '2026-07-02', netFlowUsd: 3 }
    ], WINDOWS)).toBeUndefined()
  })

  it('returns undefined for empty input instead of reporting a zero window', () => {
    expect(computeEtfCumulativeFlow([], WINDOWS)).toBeUndefined()
  })

  it('reports single-row coverage without inventing missing days', () => {
    expect(computeEtfCumulativeFlow(rows([7]), WINDOWS)).toEqual([
      { windowDays: 5, coveredDays: 1, netFlowUsd: 7, complete: false },
      { windowDays: 20, coveredDays: 1, netFlowUsd: 7, complete: false }
    ])
  })

  it.each([
    ['a missing netFlowUsd', [{ tradingDate: '2026-07-01' }]],
    ['a non-numeric netFlowUsd', [{ tradingDate: '2026-07-01', netFlowUsd: '1' }]],
    ['a non-finite netFlowUsd', [{ tradingDate: '2026-07-01', netFlowUsd: Number.POSITIVE_INFINITY }]],
    ['a negative-zero netFlowUsd', [{ tradingDate: '2026-07-01', netFlowUsd: -0 }]],
    ['a missing tradingDate', [{ netFlowUsd: 1 }]],
    ['an impossible tradingDate', [{ tradingDate: '2026-02-30', netFlowUsd: 1 }]],
    ['a non-canonical tradingDate', [{ tradingDate: '2026-7-1', netFlowUsd: 1 }]],
    ['a non-row entry', [null]]
  ])('fails closed for %s', (_label, input) => {
    expect(computeEtfCumulativeFlow(input, WINDOWS)).toBeUndefined()
  })

  it('fails closed for a non-array input', () => {
    expect(computeEtfCumulativeFlow(undefined, WINDOWS)).toBeUndefined()
    expect(computeEtfCumulativeFlow({ rows: [] }, WINDOWS)).toBeUndefined()
  })
})

describe('window lengths are the caller’s', () => {
  it('answers only the window it was asked for', () => {
    expect(computeEtfCumulativeFlow(rows(Array.from({ length: 20 }, (_, index) => index + 1)), SIGNAL)).toEqual([
      { windowDays: 3, coveredDays: 3, netFlowUsd: 57, complete: true }
    ])
  })

  it('keeps the three-day window incomplete on two days of data', () => {
    expect(computeEtfCumulativeFlow(rows([-4, -9]), SIGNAL)).toEqual([
      { windowDays: 3, coveredDays: 2, netFlowUsd: -13, complete: false }
    ])
  })

  it('fails closed for a window list that repeats or names no window', () => {
    expect(computeEtfCumulativeFlow(rows([1, 2, 3]), [3, 3])).toBeUndefined()
    expect(computeEtfCumulativeFlow(rows([1, 2, 3]), [])).toBeUndefined()
    expect(computeEtfCumulativeFlow(rows([1, 2, 3]), [0])).toBeUndefined()
    expect(computeEtfCumulativeFlow(rows([1, 2, 3]), [1.5])).toBeUndefined()
  })
})

describe('reading one window back', () => {
  it('returns the window only when it was complete', () => {
    const complete = computeEtfCumulativeFlow(rows([-40, -40, -40]), SIGNAL)
    expect(latestCompleteWindow(complete, 3)).toMatchObject({ windowDays: 3, complete: true })

    const short = computeEtfCumulativeFlow(rows([-40, -40]), SIGNAL)
    expect(latestCompleteWindow(short, 3)).toBeUndefined()
  })

  it('does not answer for a window that was never computed', () => {
    expect(latestCompleteWindow(computeEtfCumulativeFlow(rows([1, 2, 3]), SIGNAL), 5)).toBeUndefined()
    expect(latestCompleteWindow(undefined, 3)).toBeUndefined()
  })
})

describe('one switch for every outlet', () => {
  // 这次空档的根子：通知先上、牌子后上，读者收到一条打开看板找不到的通知。开关收成一张表，
  // 牌子是总闸；任何出口都不许在它关着时自己开。
  it('closes every outlet while the panel switch is closed', () => {
    expect(isEtfFlowSignalOutletOpen({ panel: false, notification: true }, 'notification')).toBe(false)
    expect(isEtfFlowSignalOutletOpen({ panel: false, notification: false }, 'notification')).toBe(false)
  })

  it('opens an outlet only when both the panel and that outlet are open', () => {
    expect(isEtfFlowSignalOutletOpen({ panel: true, notification: true }, 'notification')).toBe(true)
    expect(isEtfFlowSignalOutletOpen({ panel: true, notification: true }, 'panel')).toBe(true)
    expect(isEtfFlowSignalOutletOpen({ panel: true, notification: false }, 'notification')).toBe(false)
  })
})

/** 连续**交易日**（不是连续日历日）：周末与休市日不占行，连续性判据才数得对。 */
function rows(values: readonly number[], firstDate = '2026-07-01'): { tradingDate: string; netFlowUsd: number }[] {
  const days: string[] = []
  let instant = Date.parse(`${firstDate}T00:00:00.000Z`)
  while (days.length < values.length) {
    const day = new Date(instant).toISOString().slice(0, 10)
    if (isUsEquityTradingDay(day)) days.push(day)
    instant += 24 * 60 * 60 * 1_000
  }
  return values.map((netFlowUsd, index) => ({ tradingDate: days[index]!, netFlowUsd }))
}
