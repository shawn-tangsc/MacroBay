import { describe, expect, it } from 'vitest'

import {
  DERIVATIVES_ANALYSIS_FACT_METRIC_LIST,
  DERIVATIVES_ANALYSIS_FACT_METRICS,
  DERIVATIVES_PERCENTILE_POLICY,
  aggregateBlockState,
  growthPercent,
  percentileRank
} from '../contracts/derivativesAnalysisExtras'

describe('X4 derivatives 分析读数契约：分位口径与纯函数', () => {
  it('分位口径单独立 metric/窗口/样本下限：OI 7 天≥100、费率 20 天≥40、多空比 7 天≥120', () => {
    expect(DERIVATIVES_PERCENTILE_POLICY.openInterest).toMatchObject({ windowMs: 7 * 24 * 3_600_000, minimumSamples: 100 })
    expect(DERIVATIVES_PERCENTILE_POLICY.funding).toMatchObject({ windowMs: 20 * 24 * 3_600_000, minimumSamples: 40 })
    expect(DERIVATIVES_PERCENTILE_POLICY.ratio).toMatchObject({ windowMs: 7 * 24 * 3_600_000, minimumSamples: 120 })
    expect(DERIVATIVES_ANALYSIS_FACT_METRIC_LIST).toEqual(expect.arrayContaining([
      'funding-estimated-rate-percent', 'funding-next-settlement-at', 'funding-basis-rate-percent',
      'liquidation-band-below-low-usd', 'liquidation-band-below-high-usd',
      'liquidation-band-below-notional-usd', 'liquidation-band-below-distance-pct',
      'liquidation-band-above-low-usd', 'liquidation-band-above-high-usd',
      'liquidation-band-above-notional-usd', 'liquidation-band-above-distance-pct',
      'liquidation-map-total-notional-usd',
      'open-interest-change-4h-pct', 'open-interest-change-4h-percentile',
      'open-interest-change-24h-percentile', 'funding-rate-percentile',
      'long-short-ratio-top-position-percentile'
    ]))
    expect(DERIVATIVES_ANALYSIS_FACT_METRICS.fundingEstimatedRatePercent).toBe('funding-estimated-rate-percent')
  })

  it('percentileRank：≤ 当前值比例（并列取一半），空样本/非法值不编分位', () => {
    expect(percentileRank([1, 2, 3, 4], 3)).toBeCloseTo(62.5)
    expect(percentileRank([2, 2, 2], 2)).toBe(50)
    expect(percentileRank([], 1)).toBeUndefined()
    expect(percentileRank([1, 2], Number.NaN)).toBeUndefined()
  })

  it('growthPercent：前值必须为正，前值 0 不补 0 而返回 undefined', () => {
    expect(growthPercent(100, 110)).toBeCloseTo(10)
    expect(growthPercent(0, 110)).toBeUndefined()
    expect(growthPercent(-1, 110)).toBeUndefined()
    expect(growthPercent(Number.NaN, 110)).toBeUndefined()
  })

  it('四态聚合：任一 available 取 available，其次 stale、empty，最后 unavailable', () => {
    const available = { state: 'available' as const, observedAt: '2026-12-24T02:00:00.000Z', value: null }
    const stale = { state: 'stale' as const, observedAt: '2026-12-24T01:00:00.000Z' }
    const empty = { state: 'empty' as const }
    const unavailable = { state: 'unavailable' as const }
    expect(aggregateBlockState([unavailable, available])).toBe('available')
    expect(aggregateBlockState([unavailable, stale])).toBe('stale')
    expect(aggregateBlockState([unavailable, empty])).toBe('empty')
    expect(aggregateBlockState([unavailable, undefined])).toBe('unavailable')
  })
})
