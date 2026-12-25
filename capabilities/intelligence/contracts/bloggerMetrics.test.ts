import { describe, expect, it } from 'vitest'

import { computeBloggerGrowth, type BloggerMetricSample } from './bloggerMetrics'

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
