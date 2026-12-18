// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'

import { intelligenceCockpitExtrasClient } from './intelligenceCockpitExtrasClient'

/**
 * 抽屉三块读口（2026-12-09）：**只认 exact-key 形状**。
 *
 * 多一个键、少一个键、`asOf` 对不上、whale.scope 不是 hyperliquid-only——一律退回
 * `unavailable`，渲染层不猜「大概是这份数」。三块各自三态，一块坏不拖另外两块。
 */
const AS_OF = '2026-12-09T05:00:00.000Z'

const valid = {
  asset: 'btc',
  asOf: AS_OF,
  liquidationBars: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ bucketAt: AS_OF, longUsd: 1e7, shortUsd: 5e6 }]
  },
  liquidationOrders: {
    state: 'available', asOf: AS_OF, stale: false,
    value: [{ createdAt: AS_OF, side: 'long', price: 45_000, qtyBase: 0.4, volUsd: 1.8e6, cexname: 'Binance' }]
  },
  whale: {
    scope: 'hyperliquid-only',
    bands: { state: 'empty', asOf: AS_OF },
    top: { state: 'unavailable', asOf: AS_OF, failureCode: 'x' }
  }
}

function setInvoke(handler: (payload: unknown) => unknown): void {
  ;(globalThis as { window?: unknown }).window = {
    platform: { products: { invoke: vi.fn(async (_p: string, _m: string, payload: unknown) => handler(payload)) } }
  }
}

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe('抽屉三块读口', () => {
  it('形状对齐：三块各自三态被原样带下来', async () => {
    setInvoke(() => valid)
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationBars.state).toBe('available')
    expect(extras.liquidationOrders.state).toBe('available')
    expect(extras.whale.bands.state).toBe('empty')
    expect(extras.whale.top.state).toBe('unavailable')
    expect(extras.whale.scope).toBe('hyperliquid-only')
  })

  it('多一个键：整份退回未接，不猜', async () => {
    setInvoke(() => ({ ...valid, extra: 1 }))
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationBars.state).toBe('unavailable')
    expect(extras.liquidationOrders.state).toBe('unavailable')
  })

  it('asOf 对不上：退回未接（不许拿上一次的数冒充）', async () => {
    setInvoke(() => ({ ...valid, asOf: '2026-12-09T04:00:00.000Z' }))
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationBars.state).toBe('unavailable')
  })

  it('whale.scope 不是 hyperliquid-only：整份退回未接', async () => {
    setInvoke(() => ({ ...valid, whale: { ...valid.whale, scope: 'binance' } }))
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.whale.bands.state).toBe('unavailable')
  })

  it('带热力图：14 行 × 12 列原样带下来（数据线 314ace86f 的形状）', async () => {
    const priceBands = Array.from({ length: 14 }, (_, index) => ({ lowPrice: 41_000 + index * 300, highPrice: 41_300 + index * 300 }))
    const bucketAt = Array.from({ length: 12 }, (_, index) =>
      new Date(Date.parse(AS_OF) - (11 - index) * 3_600_000).toISOString())
    const cells = priceBands.map((_, row) => bucketAt.map((__, column) => (row + column) % 5 === 0 ? 0 : (row + 1) * 1e5))
    setInvoke(() => ({
      ...valid,
      liquidationHeatmap: { state: 'available', asOf: AS_OF, stale: false, value: { priceBands, bucketAt, cells } }
    }))
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationHeatmap?.state).toBe('available')
    if (extras.liquidationHeatmap?.state !== 'available') return
    expect(extras.liquidationHeatmap.value.priceBands).toHaveLength(14)
    expect(extras.liquidationHeatmap.value.bucketAt).toHaveLength(12)
    expect(extras.liquidationHeatmap.value.cells).toHaveLength(14)
    expect(extras.liquidationHeatmap.value.cells[0]).toHaveLength(12)
  })

  it('热力图行列对不齐：这一段退回未接，前三块照常', async () => {
    setInvoke(() => ({
      ...valid,
      liquidationHeatmap: {
        state: 'available', asOf: AS_OF, stale: false,
        value: {
          priceBands: [{ lowPrice: 41_000, highPrice: 41_300 }, { lowPrice: 41_300, highPrice: 41_600 }],
          bucketAt: [AS_OF],
          cells: [[1e5], [1e5], [1e5]]
        }
      }
    }))
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationHeatmap?.state).toBe('unavailable')
    expect(extras.liquidationBars.state).toBe('available')
  })

  it('IPC 不在：三块都是未接，不抛错', async () => {
    const extras = await intelligenceCockpitExtrasClient.queryCockpitExtras({ asOf: AS_OF, asset: 'btc' })
    expect(extras.liquidationBars.state).toBe('unavailable')
    expect(extras.liquidationOrders.state).toBe('unavailable')
  })
})
