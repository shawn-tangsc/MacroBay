import { describe, expect, it } from 'vitest'

import { queryDerivativesAnalysisExtras, type DerivativesAnalysisExtrasDeps } from './derivativesAnalysisExtrasQuery'

const HOUR = 3_600_000
const DAY = 24 * HOUR
const asOf = '2026-12-24T02:00:00.000Z'
const asOfMs = Date.parse(asOf)

function series<T>(count: number, stepMs: number, make: (index: number, atMs: number) => T) {
  return Array.from({ length: count }, (_, index) => make(index, asOfMs - (count - 1 - index) * stepMs))
}

function deps(overrides: Partial<DerivativesAnalysisExtrasDeps> = {}): DerivativesAnalysisExtrasDeps {
  return {
    premiumIndex: async () => ({
      state: 'available' as const,
      value: { observedAtMs: asOfMs - 5_000, nextFundingTimeMs: asOfMs + 6 * HOUR, estimatedFundingRatePercent8h: 0.0123 }
    }),
    basis: async () => ({ basisRate: 0.00045 }),
    liquidation: async () => ({
      state: 'available' as const,
      value: {
        collectedBucketMs: asOfMs - 2 * HOUR,
        levels: [{ price: 99_000, notionalUsd: 150_000_000 }, { price: 101_000, notionalUsd: 80_000_000 }]
      }
    }),
    markPrice: async () => 100_000,
    openInterestSeries: async () => series(168, HOUR, (index, atMs) => ({
      observedAt: new Date(atMs).toISOString(), notionalUsd: 1_000 + index * 2
    })),
    fundingSeries: async () => series(60, 8 * HOUR, (index, atMs) => ({
      observedAt: new Date(atMs).toISOString(), ratePercent: index % 5 - 2
    })),
    ratioSeries: async () => series(168, HOUR, (index, atMs) => ({
      bucketMs: atMs, topPositions: 1 + (index % 10) / 10
    })),
    ...overrides
  }
}

describe('X4 三块读数查询：四态、新鲜度、样本下限', () => {
  it('数据齐全：三块都 available，分位在 0–100，基差转百分数，强平带带标记价', async () => {
    const result = await queryDerivativesAnalysisExtras(deps(), asOf)
    expect(result.premiumIndex.state).toBe('available')
    expect(result.premiumIndex.btc).toMatchObject({
      state: 'available',
      value: {
        nextFundingTime: new Date(asOfMs + 6 * HOUR).toISOString(),
        estimatedFundingRatePercent: 0.0123,
        basisRatePercent: 0.045
      }
    })
    expect(result.liquidationBands.state).toBe('available')
    const bands = result.liquidationBands.btc
    expect(bands?.state).toBe('available')
    if (bands?.state === 'available') {
      expect(bands.value.totalNotionalUsd).toBe(230_000_000)
      expect(bands.value.markPrice).toBe(100_000)
    }
    const percentiles = result.percentiles.btc
    expect(percentiles?.state).toBe('available')
    if (percentiles?.state === 'available') {
      expect(percentiles.value.gaps).toEqual([])
      expect(percentiles.value.openInterestChange4hPct).toBeDefined()
      expect(percentiles.value.openInterestChange4hPercentile).toBeGreaterThanOrEqual(0)
      expect(percentiles.value.openInterestChange4hPercentile).toBeLessThanOrEqual(100)
      expect(percentiles.value.openInterestChange24hPercentile).toBeGreaterThanOrEqual(0)
      expect(percentiles.value.fundingRatePercentile).toBeGreaterThanOrEqual(0)
      expect(percentiles.value.ratioTopPositionsPercentile).toBeGreaterThanOrEqual(0)
    }
  })

  it('样本不足：不写分位、每条 metric 记具名缺口，不补 0', async () => {
    const result = await queryDerivativesAnalysisExtras(deps({
      openInterestSeries: async () => series(10, HOUR, (index, atMs) => ({
        observedAt: new Date(atMs).toISOString(), notionalUsd: 1_000 + index
      })),
      fundingSeries: async () => series(5, 8 * HOUR, (index, atMs) => ({
        observedAt: new Date(atMs).toISOString(), ratePercent: index
      })),
      ratioSeries: async () => series(10, HOUR, (index, atMs) => ({ bucketMs: atMs, topPositions: 1.1 }))
    }), asOf)
    const value = result.percentiles.btc
    expect(value?.state).toBe('available')
    if (value?.state === 'available') {
      expect(value.value.openInterestChange4hPercentile).toBeUndefined()
      expect(value.value.openInterestChange24hPercentile).toBeUndefined()
      expect(value.value.fundingRatePercentile).toBeUndefined()
      expect(value.value.ratioTopPositionsPercentile).toBeUndefined()
      expect(value.value.gaps).toEqual(expect.arrayContaining([
        'open-interest-change-4h', 'open-interest-change-24h', 'funding-rate', 'long-short-ratio-top-position'
      ]))
    }
  })

  it('过期与读不到：premiumIndex 超 60s / 清算快照超 5h → stale；序列都读不到 → unavailable', async () => {
    const result = await queryDerivativesAnalysisExtras(deps({
      premiumIndex: async () => ({ state: 'available' as const, value: { observedAtMs: asOfMs - 61_000, estimatedFundingRatePercent8h: 0.01 } }),
      liquidation: async () => ({ state: 'available' as const, value: { collectedBucketMs: asOfMs - 5 * HOUR - 1, levels: [{ price: 1, notionalUsd: 1 }] } }),
      openInterestSeries: async () => undefined,
      fundingSeries: async () => undefined,
      ratioSeries: async () => undefined
    }), asOf)
    expect(result.premiumIndex.btc).toMatchObject({ state: 'stale' })
    expect(result.premiumIndex.state).toBe('stale')
    expect(result.liquidationBands.btc).toMatchObject({ state: 'stale' })
    expect(result.liquidationBands.state).toBe('stale')
    expect(result.percentiles.state).toBe('unavailable')
    expect(result.percentiles.btc).toEqual({ state: 'unavailable' })
  })

  it('标记价读不到：强平带仍 available 但 value 不带 markPrice（距离由投影层不写）', async () => {
    const result = await queryDerivativesAnalysisExtras(deps({ markPrice: async () => undefined }), asOf)
    const bands = result.liquidationBands.btc
    expect(bands?.state).toBe('available')
    if (bands?.state === 'available') {
      expect('markPrice' in bands.value).toBe(false)
      expect(bands.value.totalNotionalUsd).toBe(230_000_000)
    }
  })

  it('premiumIndex 读不到 / 空：block state 按四态聚合，不抛错', async () => {
    const unavailable = await queryDerivativesAnalysisExtras(deps({
      premiumIndex: async () => ({ state: 'unavailable' as const })
    }), asOf)
    expect(unavailable.premiumIndex.state).toBe('unavailable')
    expect(unavailable.premiumIndex.btc).toEqual({ state: 'unavailable' })
    const empty = await queryDerivativesAnalysisExtras(deps({
      premiumIndex: async () => ({ state: 'empty' as const })
    }), asOf)
    expect(empty.premiumIndex.state).toBe('empty')
  })
})
