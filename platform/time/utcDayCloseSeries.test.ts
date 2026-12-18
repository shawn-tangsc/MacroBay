import { describe, expect, it } from 'vitest'

import { isUtcDayCloseSeries, utcDayCloseSeries } from './utcDayCloseSeries'

const row = (observedAt: string, close: number) => ({ observedAt, close })

describe('utc day closes', () => {
  it('keeps the newest observation of each UTC day as that day’s close', () => {
    const series = utcDayCloseSeries([
      row('2026-11-01T01:00:00.000Z', 1),
      row('2026-11-01T23:45:00.000Z', 2),
      row('2026-11-02T23:45:00.000Z', 3)
    ], (item) => item.observedAt, (item) => item.close, 60)
    expect(series).toEqual({
      unit: 'utc-day',
      samples: 2,
      points: [{ day: '2026-11-01', close: 2 }, { day: '2026-11-02', close: 3 }]
    })
  })

  it('does not create a sample for a day with no observation', () => {
    // 11-01 then 11-04: the three silent days are absent samples, not carried-forward closes.
    const series = utcDayCloseSeries([
      row('2026-11-01T23:45:00.000Z', 1),
      row('2026-11-04T23:45:00.000Z', 4)
    ], (item) => item.observedAt, (item) => item.close, 60)
    expect(series.samples).toBe(2)
    expect(series.points.map((point) => point.day)).toEqual(['2026-11-01', '2026-11-04'])
    // Filling the gap would make this 5 — the count that lets five days pose as twenty.
    expect(series.samples).not.toBe(5)
  })

  it('reports fewer than the percentile needs instead of padding the count', () => {
    const rows = Array.from({ length: 19 }, (_, index) => row(`2026-11-${String(index + 1).padStart(2, '0')}T23:45:00.000Z`, index))
    const series = utcDayCloseSeries(rows, (item) => item.observedAt, (item) => item.close, 60)
    expect(series.samples).toBe(19)
  })

  it('keeps the newest days when history exceeds the payload cap', () => {
    const rows = Array.from({ length: 30 }, (_, index) => row(`2026-10-${String(index + 1).padStart(2, '0')}T23:45:00.000Z`, index))
    const series = utcDayCloseSeries(rows, (item) => item.observedAt, (item) => item.close, 20)
    expect(series.samples).toBe(20)
    expect(series.points[0]!.day).toBe('2026-10-11')
    expect(series.points.at(-1)!.day).toBe('2026-10-30')
  })

  it('sorts by day even when rows arrive out of order', () => {
    const series = utcDayCloseSeries([
      row('2026-11-02T23:45:00.000Z', 2),
      row('2026-11-01T23:45:00.000Z', 1)
    ], (item) => item.observedAt, (item) => item.close, 60)
    expect(series.points.map((point) => point.day)).toEqual(['2026-11-01', '2026-11-02'])
  })

  it('rejects a series whose sample count does not match its points', () => {
    const series = utcDayCloseSeries([row('2026-11-01T23:45:00.000Z', 1)], (item) => item.observedAt, (item) => item.close, 60)
    expect(isUtcDayCloseSeries(series)).toBe(true)
    expect(isUtcDayCloseSeries({ ...series, samples: 20 })).toBe(false)
    expect(isUtcDayCloseSeries({ unit: 'trading-day', samples: 1, points: [{ day: '2026-11-01', close: 1 }] })).toBe(false)
    expect(isUtcDayCloseSeries({ unit: 'utc-day', samples: 2, points: [{ day: '2026-11-01', close: 1 }, { day: '2026-11-01', close: 2 }] })).toBe(false)
  })
})
