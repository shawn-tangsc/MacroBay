import { describe, expect, it } from 'vitest'

import { utcDayCloseSeries } from '../../../contracts/intelligenceQueryContracts'
import { dayClosePercentile, dayClosePercentilePolicy, isDayClosePercentile, type DayCloseSeriesInput } from './dayClosePercentile'

/** `count` consecutive UTC days ending at 2026-11-30, closes ascending from 1. */
function series(count: number, close: (index: number) => number = (index) => index + 1, unit: DayCloseSeriesInput['unit'] = 'utc-day'): DayCloseSeriesInput {
  const end = Date.parse('2026-11-30T00:00:00.000Z')
  const points = Array.from({ length: count }, (_, index) => ({
    day: new Date(end - (count - 1 - index) * 86_400_000).toISOString().slice(0, 10),
    close: close(index)
  }))
  return { unit, samples: points.length, points }
}

describe('day close percentile', () => {
  it('publishes a number only from twenty sampling days', () => {
    const result = dayClosePercentile(series(20))
    expect(result).toEqual({
      state: 'available',
      unit: 'utc-day',
      samples: 20,
      // 20 个递增收盘、最新那笔最大：低于它的有 19 个 —— 19/20 = 95%。
      value: 95,
      from: '2026-11-11',
      to: '2026-11-30'
    })
  })

  it('has no value field at all below twenty samples', () => {
    const result = dayClosePercentile(series(19))
    expect(result.state).toBe('insufficient')
    // 不是 0、不是空串：这个键根本不在结果里。
    expect('value' in result).toBe(false)
    expect(result).toMatchObject({ state: 'insufficient', samples: 19, minimumSamples: 20, reason: 'too-few-samples', to: '2026-11-30' })
    expect(isDayClosePercentile(result)).toBe(true)
  })

  it('counts the days that actually have a close, so three silent days make 17', () => {
    // 二十个自然日里缺了三天：序列自己只带 17 个点，样本数就是 17，落 insufficient。
    // 补前值会让它变成 20 并印出一个数字——那正是这条要挡的。
    const full = series(20)
    const withHoles = { ...full, samples: 17, points: full.points.filter((_, index) => index !== 3 && index !== 9 && index !== 15) }
    const result = dayClosePercentile(withHoles)
    expect(result.state).toBe('insufficient')
    if (result.state !== 'insufficient') throw new Error('expected insufficient')
    expect(result.samples).toBe(17)
    expect('value' in result).toBe(false)
  })

  it('refuses a series whose sample count disagrees with its points', () => {
    const padded = { ...series(20), samples: 20, points: series(17).points }
    expect(dayClosePercentile(padded)).toEqual({
      state: 'unavailable', failureCode: 'day-close-percentile-unavailable', reason: 'sample-count-mismatch'
    })
  })

  it('keeps the sampling unit the caller brought in', () => {
    expect(dayClosePercentile(series(20, (index) => index, 'trading-day'))).toMatchObject({ unit: 'trading-day' })
    expect(dayClosePercentile(series(20, (index) => index, 'trading-day'))).toMatchObject({ state: 'available', samples: 20, value: 95 })
  })

  it('reads a flat window as 0, the same rule the sentiment card ranks with', () => {
    expect(dayClosePercentile(series(20, () => 42))).toMatchObject({ state: 'available', value: 0 })
  })

  it('takes the day-close series the read path produces without reshaping it', () => {
    const rows = Array.from({ length: 21 }, (_, index) => ({
      observedAt: new Date(Date.parse('2026-11-10T23:45:00.000Z') + index * 86_400_000).toISOString(),
      notionalUsd: index
    }))
    const closes = utcDayCloseSeries(rows, (row) => row.observedAt, (row) => row.notionalUsd, 40)
    const result = dayClosePercentile(closes)
    expect(result).toMatchObject({ state: 'available', samples: 21, unit: 'utc-day', value: 95 })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.from).toBe('2026-11-10')
  })

  it('separates a missing series from an unusable one', () => {
    expect(dayClosePercentile(undefined)).toEqual({ state: 'unavailable', failureCode: 'day-close-percentile-unavailable', reason: 'no-series' })
    expect(dayClosePercentile({ ...series(20), unit: 'calendar-day' as never })).toMatchObject({ reason: 'invalid-unit' })
    expect(dayClosePercentile({ ...series(20), points: [...series(20).points].reverse() })).toMatchObject({ reason: 'days-not-ascending' })
    expect(dayClosePercentile({ ...series(20), points: series(20).points.map((point, index) => index === 19 ? { ...point, close: Number.NaN } : point) })).toMatchObject({ reason: 'invalid-close' })
  })

  it('rejects an insufficient reading that carries a value', () => {
    const result = dayClosePercentile(series(19))
    expect(isDayClosePercentile({ ...result, value: 0 })).toBe(false)
    expect(isDayClosePercentile({ ...result, value: '' })).toBe(false)
    expect(isDayClosePercentile({ ...dayClosePercentile(series(20)), samples: 19 })).toBe(false)
    expect(dayClosePercentilePolicy.minimumSamples).toBe(20)
  })
})
