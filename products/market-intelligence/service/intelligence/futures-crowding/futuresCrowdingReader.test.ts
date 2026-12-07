import { describe, expect, it, vi } from 'vitest'

import { FUTURES_CROWDING_FRESHNESS_MS } from '../../../contracts/futuresCrowdingReadPath'
import { createFuturesCrowdingReader } from './futuresCrowdingReader'

/**
 * 库优先（2026-12-07 用户拍板落库）：**库新鲜时一次请求都不发**。
 *
 * 这条用**请求计数**断言，不用「两次结果相等」——结果相等在「每次都现取」的实现下也成立，
 * 那种断言等于没有。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'
const asOfMs = Date.parse(asOf)
const windowMs = 7 * 24 * hour

const ratioRows = Array.from({ length: 3 }, (_, index) => ({
  bucketMs: asOfMs - (2 - index) * hour,
  topPositions: 1.6 + index / 100,
  topAccounts: 2.1 + index / 100,
  allAccounts: 1.9 + index / 100
}))

function harness(input: Readonly<{
  ratioFresh?: boolean
  footprintFresh?: boolean
  liquidationFresh?: boolean
}>) {
  const bucket = (fresh: boolean | undefined): number => fresh === false ? asOfMs - 10 * FUTURES_CROWDING_FRESHNESS_MS : asOfMs - hour
  const store = {
    readRatioSeries: vi.fn(async () => input.ratioFresh === false
      ? { state: 'empty' as const }
      : { state: 'available' as const, value: ratioRows.map((row) => ({ ...row, bucketMs: bucket(input.ratioFresh) - (asOfMs - row.bucketMs) })) }),
    readFootprint: vi.fn(async () => input.footprintFresh === false
      ? { state: 'empty' as const }
      : {
          state: 'available' as const,
          value: {
            collectedBucketMs: bucket(input.footprintFresh), windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
            barMs: hour, bars: 168,
            bands: [{ lowPrice: 44_400, highPrice: 44_700, buyBase: 66_000, sellBase: 66_361 }]
          }
        }),
    readLiquidation: vi.fn(async () => input.liquidationFresh === false
      ? { state: 'empty' as const }
      : {
          state: 'available' as const,
          value: {
            collectedBucketMs: bucket(input.liquidationFresh), windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
            lastPrice: 44_500, rangeLow: 40_975, rangeHigh: 53_933,
            levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
          }
        }),
    upsertRatio: vi.fn(async () => true),
    upsertLiquidation: vi.fn(async () => true)
  }
  const read = {
    ratios: vi.fn(async () => ({
      state: 'available' as const, asOf, asset: 'btc' as const, barMs: hour, windowMs,
      points: {
        topPositions: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.65 }],
        topAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 2.1 }],
        allAccounts: [{ observedAt: '2026-12-07T10:00:00.000Z', ratio: 1.9 }]
      }
    })),
    footprint: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'x' })),
    liquidationMap: vi.fn(async () => ({
      state: 'available' as const, asOf, asset: 'btc' as const, lastPrice: 47_927,
      rangeLow: 40_975, rangeHigh: 53_933, notionalUnit: 'usd' as const, estimated: true as const,
      levels: [{ price: 41_300, notionalUsd: 5.0e8 }]
    }))
  }
  const reader = createFuturesCrowdingReader({
    read: read as never, store: store as never, now: () => asOf
  })
  return { reader, read, store }
}

describe('库优先读路径', () => {
  it('库新鲜：多空比一次现取请求都不发（计数断言）', async () => {
    const { reader, read } = harness({ ratioFresh: true })
    const result = await reader.ratios({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    expect(read.ratios).toHaveBeenCalledTimes(0)
  })

  it('库新鲜：清算地图零请求，且现价与区间来自同一份快照', async () => {
    const { reader, read } = harness({ liquidationFresh: true })
    const result = await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(result).toMatchObject({ state: 'available', lastPrice: 44_500, rangeLow: 40_975, rangeHigh: 53_933 })
    expect(read.liquidationMap).toHaveBeenCalledTimes(0)
  })

  it('库过期：才现取，并把结果回写', async () => {
    const { reader, read, store } = harness({ ratioFresh: false, liquidationFresh: false })
    await reader.ratios({ asOf, asset: 'btc' })
    expect(read.ratios).toHaveBeenCalledTimes(1)
    expect(store.upsertRatio).toHaveBeenCalled()
    await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(read.liquidationMap).toHaveBeenCalledTimes(1)
    expect(store.upsertLiquidation).toHaveBeenCalled()
  })

  it('新鲜度用同一个常量：2 小时', () => {
    expect(FUTURES_CROWDING_FRESHNESS_MS).toBe(2 * hour)
  })
})
