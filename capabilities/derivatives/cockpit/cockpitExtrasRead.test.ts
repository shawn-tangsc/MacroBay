import { describe, expect, it } from 'vitest'

import { readCockpitExtras } from './cockpitExtrasRead'
import type { CockpitStore } from '../store/cockpitStore'

/**
 * 抽屉三块读口（2026-12-09）：**三态逐块独立**，不许合并、不许写 0。
 *
 * 四条判据：
 * - 库有数据 → `available`，形状与字段单位对（桶是 UTC ISO、金额美元、币量 base）；
 * - 库确实没有 → `empty`；
 * - 库打不开/缺列 → `unavailable` + 原因码（**不折成 empty**）；
 * - 空数组不等于「有数据」：库说有行、映射后为 0 条时仍判 `empty`，不许给一张空图当 0。
 */
const AS_OF = '2026-12-09T05:00:00.000Z'
const HOUR = 60 * 60 * 1_000

function store(overrides: Partial<Record<keyof CockpitStore, unknown>> = {}): CockpitStore {
  const empty = async () => ({ state: 'empty' as const })
  return {
    readLiquidationBuckets: empty,
    readLiquidationOrderTop: empty,
    readWhaleAgg: empty,
    readWhaleTop: empty,
    ...overrides
  } as unknown as CockpitStore
}

describe('抽屉三块读口', () => {
  it('三块都从库里取到：桶是 UTC ISO、金额美元、巨鲸 scope 固定', async () => {
    const read = await readCockpitExtras({ asset: 'btc', asOf: AS_OF }, store({
      readLiquidationBuckets: async () => ({
        state: 'available' as const,
        value: [{ bucketMs: Date.parse('2026-12-09T04:00:00.000Z'), longUsd: 1_200_000, shortUsd: 300_000 }]
      }),
      readLiquidationOrderTop: async () => ({
        state: 'available' as const,
        value: [{
          price: 47_480, qtyBase: 0.5, volUsd: 23_740, side: 'long' as const,
          cexname: 'Binance', createdAtMs: Date.parse('2026-12-09T04:30:00.000Z')
        }]
      }),
      readWhaleAgg: async () => ({
        state: 'available' as const,
        value: [{ direction: 'short' as const, priceBandLow: 44_700, positions: 3, sizeBase: 12, positionUsd: 5_700_000, marginUsd: 400_000 }]
      }),
      readWhaleTop: async () => ({
        state: 'available' as const,
        value: [{ userId: '0xabc', direction: 'short' as const, entryPrice: 46_000, leverage: 20, liquidationPrice: 48_000, sizeBase: 2, positionUsd: 92_000 }]
      })
    }))

    expect(read.liquidationBars.state).toBe('available')
    if (read.liquidationBars.state === 'available') {
      expect(read.liquidationBars.value[0]?.bucketAt).toBe('2026-12-09T04:00:00.000Z')
      expect(read.liquidationBars.value[0]?.longUsd).toBe(1_200_000)
    }
    expect(read.liquidationOrders.state).toBe('available')
    if (read.liquidationOrders.state === 'available') {
      expect(read.liquidationOrders.value[0]).toMatchObject({ side: 'long', volUsd: 23_740, cexname: 'Binance' })
      expect(read.liquidationOrders.value[0]?.createdAt).toBe('2026-12-09T04:30:00.000Z')
    }
    expect(read.whale.scope).toBe('hyperliquid-only')
    expect(read.whale.bands.state).toBe('available')
    expect(read.whale.top.state).toBe('available')
  })

  it('库确实没有 → empty；库打不开/缺列 → unavailable，两者不许合并', async () => {
    const emptyRead = await readCockpitExtras({ asset: 'btc', asOf: AS_OF }, store())
    expect(emptyRead.liquidationBars.state).toBe('empty')
    expect(emptyRead.liquidationOrders.state).toBe('empty')
    expect(emptyRead.whale.bands.state).toBe('empty')

    const broken = store({
      readLiquidationBuckets: async () => ({ state: 'unavailable' as const }),
      readLiquidationOrderTop: async () => ({ state: 'unavailable' as const }),
      readWhaleAgg: async () => ({ state: 'unavailable' as const }),
      readWhaleTop: async () => ({ state: 'unavailable' as const })
    })
    const brokenRead = await readCockpitExtras({ asset: 'eth', asOf: AS_OF }, broken)
    expect(brokenRead.liquidationBars).toMatchObject({ state: 'unavailable', failureCode: 'cockpit-extras-unavailable' })
    expect(brokenRead.liquidationOrders.state).toBe('unavailable')
    expect(brokenRead.whale.bands.state).toBe('unavailable')
  })

  it('空数组不等于有数据：映射后 0 条仍判 empty（不画一张空图当 0）', async () => {
    const read = await readCockpitExtras({ asset: 'btc', asOf: AS_OF }, store({
      readLiquidationBuckets: async () => ({ state: 'available' as const, value: [] }),
      readLiquidationOrderTop: async () => ({ state: 'available' as const, value: [] })
    }))
    expect(read.liquidationBars.state).toBe('empty')
    expect(read.liquidationOrders.state).toBe('empty')
  })

  it('爆仓单按时间倒序取最新 100 条，桶只留最近 48 个', async () => {
    const buckets = Array.from({ length: 60 }, (_, index) => ({
      bucketMs: Date.parse(AS_OF) - (60 - index) * HOUR, longUsd: 1, shortUsd: 1
    }))
    const orders = Array.from({ length: 120 }, (_, index) => ({
      price: 1, qtyBase: 1, volUsd: index, side: 'long' as const, cexname: 'Binance',
      createdAtMs: Date.parse(AS_OF) - (120 - index) * 60_000
    }))
    const read = await readCockpitExtras({ asset: 'btc', asOf: AS_OF }, store({
      readLiquidationBuckets: async () => ({ state: 'available' as const, value: buckets }),
      readLiquidationOrderTop: async () => ({ state: 'available' as const, value: orders })
    }))
    if (read.liquidationBars.state === 'available') expect(read.liquidationBars.value).toHaveLength(48)
    if (read.liquidationOrders.state === 'available') {
      expect(read.liquidationOrders.value).toHaveLength(100)
      // 倒序：第一条是最近的（volUsd 最大的那条不是判据，时间是）。
      expect(read.liquidationOrders.value[0]?.createdAt > read.liquidationOrders.value[99]!.createdAt).toBe(true)
    }
  })
})
