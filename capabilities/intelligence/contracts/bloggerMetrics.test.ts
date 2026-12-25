import { describe, expect, it } from 'vitest'

import {
  bloggerGrowthBandOf,
  bloggerGrowthThresholds,
  computeBloggerGrowth,
  computeBloggerPushSpeed,
  type BloggerMetricSample
} from './bloggerMetrics'

const POSTED = '2026-12-25T06:00:00.000Z'

function sample(observedAt: string, views: number | undefined): BloggerMetricSample {
  return { observedAt, source: 'media', counts: views === undefined ? {} : { views } }
}

describe('computeBloggerGrowth（展示用 45–90 分钟基线）', () => {
  it('首样本 / 无基线 / 回落 / 发布前或超 6h 都不给增速', () => {
    expect(computeBloggerGrowth({ publishedAt: POSTED, asOf: '2026-12-25T06:10:00.000Z', samples: [] })).toEqual({ state: 'no-samples' })
    expect(computeBloggerGrowth({
      publishedAt: POSTED, asOf: '2026-12-25T06:10:00.000Z', samples: [sample('2026-12-25T06:10:00.000Z', 100)]
    })).toEqual({ state: 'missing-baseline' })
    expect(computeBloggerGrowth({
      publishedAt: POSTED, asOf: '2026-12-25T07:30:00.000Z',
      samples: [sample('2026-12-25T06:10:00.000Z', 100), sample('2026-12-25T07:20:00.000Z', 80)]
    })).toEqual({ state: 'decrease' })
    expect(computeBloggerGrowth({ publishedAt: POSTED, asOf: '2026-12-25T05:59:59.000Z', samples: [] })).toEqual({ state: 'not-eligible' })
    expect(computeBloggerGrowth({ publishedAt: POSTED, asOf: '2026-12-25T12:00:00.001Z', samples: [] })).toEqual({ state: 'outside-6h' })
  })

  it('picks the latest valid baseline within [T1−90m, T1−45m] and rounds with actual elapsed hours', () => {
    const result = computeBloggerGrowth({
      publishedAt: POSTED,
      asOf: '2026-12-25T08:00:00.000Z',
      samples: [
        sample('2026-12-25T06:20:00.000Z', 100),
        sample('2026-12-25T06:40:00.000Z', 250),
        sample('2026-12-25T07:00:00.000Z', 500),
        sample('2026-12-25T07:10:00.000Z', 600),
        sample('2026-12-25T07:40:00.000Z', 1000)
      ]
    })
    expect(result).toMatchObject({
      state: 'available',
      // 基线取 [T1−90m, T1−45m] = [06:10, 06:55] 内最近的有效样本 06:40 (250)；
      // Δ=750 / 1 小时 = 750。
      growthPerHour: 750,
      rawPerHour: 750,
      t0ObservedAt: '2026-12-25T06:40:00.000Z',
      t1ObservedAt: '2026-12-25T07:40:00.000Z',
      fromViews: 250,
      toViews: 1000
    })
  })

  it('ignores samples outside 6h / after asOf, and does not use older samples to fill a baseline gap', () => {
    expect(computeBloggerGrowth({
      publishedAt: POSTED,
      asOf: '2026-12-25T07:50:00.000Z',
      samples: [
        sample('2026-12-25T06:00:00.000Z', 100),
        sample('2026-12-25T06:05:00.000Z', 120),
        sample('2026-12-25T07:40:00.000Z', 900),
        sample('2026-12-25T07:55:00.000Z', 999)
      ]
    })).toEqual({ state: 'missing-baseline' })
  })
})

describe('博主帖高增速推送口径（与展示口径分开）', () => {
  const minute = 60_000
  const hour = 60 * minute
  const at = (offsetMs: number) => new Date(Date.parse(POSTED) + offsetMs).toISOString()
  const asOfAt = (offsetMs: number) => at(offsetMs)

  it('age bands: 半开边界与 6h 整点仍判，>6h 不判；阈值两列与产品一致', () => {
    expect(bloggerGrowthBandOf(0)?.ageBand).toBe('0-30m')
    expect(bloggerGrowthBandOf(30 * minute - 1)?.ageBand).toBe('0-30m')
    expect(bloggerGrowthBandOf(30 * minute)?.ageBand).toBe('30-60m')
    expect(bloggerGrowthBandOf(60 * minute)?.ageBand).toBe('1-2h')
    expect(bloggerGrowthBandOf(120 * minute)?.ageBand).toBe('2-4h')
    expect(bloggerGrowthBandOf(240 * minute)?.ageBand).toBe('4-6h')
    expect(bloggerGrowthBandOf(360 * minute)?.ageBand).toBe('4-6h')
    expect(bloggerGrowthBandOf(360 * minute + 1)).toBeUndefined()
    expect(bloggerGrowthThresholds.bands.map((band) => [band.ageBand, band['we-media'], band.phone])).toEqual([
      ['0-30m', 800, 1_500], ['30-60m', 2_000, 4_000], ['1-2h', 3_000, 5_000],
      ['2-4h', 2_000, 3_500], ['4-6h', 1_000, 2_000]
    ])
  })

  it('push window by age: <1h 10m, 1–2h 30m, 2–6h 60m', () => {
    const speedAt = (ageMs: number) => {
      const windowMs = ageMs < hour ? 10 * minute : ageMs < 2 * hour ? 30 * minute : hour
      return computeBloggerPushSpeed({
        publishedAt: POSTED,
        asOf: asOfAt(ageMs),
        samples: [
          sample(at(ageMs - windowMs - 5 * minute), 100),
          sample(at(ageMs - 5 * minute), 400)
        ]
      })
    }
    expect(speedAt(59 * minute)).toMatchObject({ state: 'available', windowMs: 10 * minute })
    expect(speedAt(60 * minute)).toMatchObject({ state: 'available', windowMs: 30 * minute })
    expect(speedAt(119 * minute)).toMatchObject({ state: 'available', windowMs: 30 * minute })
    expect(speedAt(120 * minute)).toMatchObject({ state: 'available', windowMs: 60 * minute })
    expect(speedAt(360 * minute)).toMatchObject({ state: 'available', windowMs: 60 * minute })
    expect(speedAt(360 * minute + 1)).toEqual({ state: 'outside-6h' })
  })

  it('requires two valid view samples, T1 freshness ≤25m, baseline slack ≤10m, no decrease', () => {
    const base = {
      publishedAt: POSTED,
      asOf: asOfAt(50 * minute),
      samples: [sample(at(10 * minute), 100), sample(at(20 * minute), 500)]
    }
    expect(computeBloggerPushSpeed({ ...base, asOf: asOfAt(45 * minute) })).toMatchObject({ state: 'available' })
    expect(computeBloggerPushSpeed({ ...base, samples: [sample(at(10 * minute), 100)] })).toEqual({ state: 'insufficient' })
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(50 * minute),
      samples: [sample(at(10 * minute), 100), sample(at(20 * minute), 500)]
    })).toMatchObject({ state: 'gap' }) // T1 20m; asOf 50m → T1 距 30m > 25m
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [sample(at(0), 100), sample(at(10 * minute), 500), sample(at(25 * minute), 900)]
    })).toMatchObject({ state: 'available' })
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [sample(at(0), 100), sample(at(3 * minute), 500), sample(at(25 * minute), 900)]
    })).toEqual({ state: 'gap' }) // 基线 T0 距 T1−W 超过 10m
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [sample(at(10 * minute), 500), sample(at(20 * minute), 900)]
    })).toMatchObject({ state: 'available' })
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [sample(at(10 * minute), 500), sample(at(20 * minute), 400)]
    })).toEqual({ state: 'decrease' })
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [sample(at(10 * minute), 500), sample(at(20 * minute), 500)]
    })).toMatchObject({ state: 'available', speedPerHour: 0 })
    expect(computeBloggerPushSpeed({
      ...base,
      asOf: asOfAt(35 * minute),
      samples: [{ observedAt: at(10 * minute), source: 'media', counts: { likes: 5 } }, sample(at(20 * minute), 900)]
    })).toEqual({ state: 'insufficient' })
  })

  it('rounds rawPerHour to integer and uses actual elapsed hours', () => {
    expect(computeBloggerPushSpeed({
      publishedAt: POSTED,
      asOf: asOfAt(40 * minute),
      samples: [sample(at(10 * minute), 0), sample(at(20 * minute), 1000)]
    })).toMatchObject({ state: 'available', speedPerHour: 6_000, rawPerHour: 6_000, elapsedMs: 10 * minute })
    expect(computeBloggerPushSpeed({
      publishedAt: POSTED,
      asOf: asOfAt(40 * minute),
      samples: [sample(at(10 * minute), 0), sample(at(20 * minute), 874)]
    })).toMatchObject({ state: 'available', speedPerHour: Math.round(874 / (10 * minute / hour)) })
  })

  it('display growth and push speed are separate implementations (different windows)', () => {
    const samples = [
      sample(at(10 * minute), 100),
      sample(at(60 * minute), 500),
      sample(at(65 * minute), 800),
      sample(at(120 * minute), 3000)
    ]
    const display = computeBloggerGrowth({ publishedAt: POSTED, asOf: asOfAt(120 * minute), samples })
    const push = computeBloggerPushSpeed({ publishedAt: POSTED, asOf: asOfAt(120 * minute), samples })
    expect(display).toMatchObject({ state: 'available' })
    expect(push).toMatchObject({ state: 'available' })
    if (display.state !== 'available' || push.state !== 'available') throw new Error('expected available')
    expect(display.growthPerHour).toBe(2400)
    expect(push.speedPerHour).toBe(2500)
  })
})
