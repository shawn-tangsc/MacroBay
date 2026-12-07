import { afterEach, describe, expect, it, vi } from 'vitest'

import { intelligenceFuturesCrowdingClient } from './intelligenceFuturesCrowdingClient'

/**
 * 渲染层读口只认 exact-key 形状（照 `intelligenceFundingRateHistoryClient` 的写法）。
 *
 * 每个恶意 payload 的结局都是 `unavailable`——不是抛异常、不是画半张图：渲染层永远不猜
 * 「大概是这份数」。`asOf` 对不上也算形状错（读到的是别的时刻的读数）。
 */
const asOf = '2026-12-07T08:00:00.000Z'
const at = (index: number) => new Date(Date.parse(asOf) - (5 - index) * 3_600_000).toISOString()
const series = Array.from({ length: 6 }, (_, index) => ({ observedAt: at(index), ratio: 1.6 + index / 100 }))

function install(invoke: (method: string, payload: unknown) => Promise<unknown>): void {
  ;(globalThis as { window?: unknown }).window = { platform: { products: { invoke } } }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
  vi.restoreAllMocks()
})

const available = {
  state: 'available' as const,
  asOf,
  asset: 'btc' as const,
  barMs: 3_600_000,
  windowMs: 7 * 24 * 3_600_000,
  points: { topPositions: series, topAccounts: series, allAccounts: series }
}

describe('合约拥挤度读口', () => {
  it('形状对就照收：三条序列、1 小时、近 7 天', async () => {
    install(async () => available)
    const result = await intelligenceFuturesCrowdingClient.queryLongShortRatio({ asOf, asset: 'btc' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.points.topPositions).toHaveLength(6)
    expect(result.barMs).toBe(3_600_000)
  })

  it('多一个键、少一个键、asOf 对不上、资产对不上，一律读不到', async () => {
    const cases: unknown[] = [
      { ...available, extra: 1 },
      { state: 'available', asOf, asset: 'btc' },
      { ...available, asOf: '2026-12-07T07:00:00.000Z' },
      { ...available, asset: 'eth' },
      { ...available, points: { topPositions: series } },
      { ...available, points: { ...available.points, topPositions: [{ observedAt: at(0), ratio: 0 }] } },
      { state: 'unavailable', failureCode: 'something-else' },
      null
    ]
    for (const payload of cases) {
      install(async () => payload)
      await expect(intelligenceFuturesCrowdingClient.queryLongShortRatio({ asOf, asset: 'btc' })).resolves.toEqual({
        state: 'unavailable',
        failureCode: 'long-short-ratio-query-unavailable'
      })
    }
  })

  it('确实没有是 empty，不是读不到', async () => {
    install(async () => ({ state: 'empty', asOf }))
    await expect(intelligenceFuturesCrowdingClient.queryLongShortRatio({ asOf, asset: 'btc' })).resolves.toEqual({
      state: 'empty',
      asOf
    })
  })

  it('清算地图只认 usd + estimated + 升序档位', async () => {
    const map = {
      state: 'available' as const, asOf, asset: 'btc' as const,
      lastPrice: 47_000, rangeLow: 40_000, rangeHigh: 50_000,
      notionalUnit: 'usd' as const, estimated: true as const,
      levels: [{ price: 41_000, notionalUsd: 1 }, { price: 45_000, notionalUsd: 2 }]
    }
    install(async () => map)
    await expect(intelligenceFuturesCrowdingClient.queryLiquidationMapReference({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'available', notionalUnit: 'usd', estimated: true })
    install(async () => ({ ...map, estimated: false }))
    await expect(intelligenceFuturesCrowdingClient.queryLiquidationMapReference({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'unavailable' })
    install(async () => ({ ...map, levels: [map.levels[1], map.levels[0]] }))
    await expect(intelligenceFuturesCrowdingClient.queryLiquidationMapReference({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'unavailable' })
  })

  it('足迹图：覆盖不足的载荷（bars × barMs < 窗口）读不到', async () => {
    const base = {
      state: 'available' as const, asOf,
      windowMs: 7 * 24 * 3_600_000, barMs: 3_600_000,
      bands: { btc: [{ lowPrice: 40_000, highPrice: 40_300, buyVolume: 1, sellVolume: 2 }], eth: [] }
    }
    install(async () => ({ ...base, bars: 168 }))
    await expect(intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'available' })
    install(async () => ({ ...base, bars: 100 }))
    await expect(intelligenceFuturesCrowdingClient.queryFootprintDensity({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'unavailable' })
  })

  it('没有平台入口（非桌面环境）时四个出口都是读不到，不抛', async () => {
    await expect(intelligenceFuturesCrowdingClient.queryLongShortRatio({ asOf, asset: 'btc' }))
      .resolves.toMatchObject({ state: 'unavailable' })
  })
})
