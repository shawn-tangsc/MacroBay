import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createCockpitSqliteStore, type CockpitStore } from './cockpitStore'

/**
 * 驾驶舱五张读数表（2026-12-08 方案获批）。
 *
 * 钉四件事：同桶重跑不新增行；桶×明细表**整桶重写**（档数变少不留孤儿）；读不到与确实没有分开；
 * prune 按桶删并报数。
 */
const hour = 3_600_000
const asOf = '2026-12-08T08:00:00.000Z'
const asOfMs = Date.parse(asOf)
const bucketMs = asOfMs - hour
const windowMs = 7 * 24 * hour

const opened: CockpitStore[] = []
const dirs: string[] = []

function open(): CockpitStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-cockpit-'))
  dirs.push(dir)
  const store = createCockpitSqliteStore(join(dir, 'perpetual-positioning.sqlite'))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('驾驶舱读数落库', () => {
  it('净头寸与爆仓额：同桶重跑覆盖，不产生第二行', async () => {
    const store = open()
    await store.upsertNetPosition({ asset: 'btc', bucketMs, netLongBase: 100, netShortBase: -50, collectedAt: asOf })
    await store.upsertNetPosition({ asset: 'btc', bucketMs, netLongBase: 120, netShortBase: -40, collectedAt: asOf })
    const net = await store.readNetPositionSeries({ asset: 'btc', asOf, windowMs })
    expect(net.state).toBe('available')
    if (net.state !== 'available') return
    expect(net.value).toHaveLength(1)
    expect(net.value[0]).toMatchObject({ netLongBase: 120, netShortBase: -40 })

    await store.upsertLiquidationBucket({ asset: 'btc', bucketMs, longUsd: 367_709, shortUsd: 1_397_938, collectedAt: asOf })
    const liq = await store.readLiquidationBuckets({ asset: 'btc', asOf, windowMs })
    expect(liq.state).toBe('available')
    if (liq.state !== 'available') return
    expect(liq.value[0]).toMatchObject({ longUsd: 367_709, shortUsd: 1_397_938 })
  })

  it('爆仓单 Top 与鲸鱼两表：整桶重写，档数变少不留孤儿', async () => {
    const store = open()
    await store.upsertLiquidationOrderTop({
      asset: 'btc', bucketMs, collectedAt: asOf,
      rows: [
        { price: 47_000, qtyBase: 1, volUsd: 200_000, side: 'long', cexname: 'Binance', createdAtMs: asOfMs - 60_000 },
        { price: 46_900, qtyBase: 2, volUsd: 150_000, side: 'short', cexname: 'Binance', createdAtMs: asOfMs - 120_000 }
      ]
    })
    await store.upsertLiquidationOrderTop({
      asset: 'btc', bucketMs, collectedAt: asOf,
      rows: [{ price: 47_100, qtyBase: 3, volUsd: 300_000, side: 'short', cexname: 'Binance', createdAtMs: asOfMs - 30_000 }]
    })
    const top = await store.readLiquidationOrderTop({ asset: 'btc', asOf, windowMs })
    expect(top.state).toBe('available')
    if (top.state !== 'available') return
    expect(top.value).toHaveLength(1)
    expect(top.value[0]).toMatchObject({ volUsd: 300_000, side: 'short' })

    await store.upsertWhaleAgg({
      asset: 'eth', bucketMs, collectedAt: asOf,
      rows: [
        { direction: 'long', priceBandLow: 1_400, positions: 3, sizeBase: 10, positionUsd: 14_000, marginUsd: 1_000 },
        { direction: 'short', priceBandLow: 1_500, positions: 2, sizeBase: 8, positionUsd: 12_000, marginUsd: 900 }
      ]
    })
    await store.upsertWhaleAgg({
      asset: 'eth', bucketMs, collectedAt: asOf,
      rows: [{ direction: 'short', priceBandLow: 1_520, positions: 1, sizeBase: 4, positionUsd: 6_000, marginUsd: 400 }]
    })
    const agg = await store.readWhaleAgg({ asset: 'eth', asOf, windowMs })
    expect(agg.state).toBe('available')
    if (agg.state !== 'available') return
    expect(agg.value).toHaveLength(1)
    expect(agg.value[0]).toMatchObject({ direction: 'short', priceBandLow: 1_520 })

    await store.upsertWhaleTop({
      asset: 'eth', bucketMs, collectedAt: asOf,
      rows: [
        { userId: '0xabc', direction: 'long', entryPrice: 1_450, leverage: 20, liquidationPrice: 1_300, sizeBase: 100, positionUsd: 145_000 },
        { userId: '0xdef', direction: 'short', entryPrice: 1_520, leverage: 10, liquidationPrice: 1_650, sizeBase: 50, positionUsd: 76_000 }
      ]
    })
    const topWhale = await store.readWhaleTop({ asset: 'eth', asOf, windowMs })
    expect(topWhale.state).toBe('available')
    if (topWhale.state !== 'available') return
    expect(topWhale.value.map((row) => row.userId)).toEqual(['0xabc', '0xdef'])
  })

  it('max-pain：快照一行，窗口与风险值都留着', async () => {
    const store = open()
    await store.upsertMaxPain({
      asset: 'btc', bucketMs, range: '24h',
      maxLongLevelUsd: 41_665_420, maxLongPrice: 49_008,
      maxShortLevelUsd: 41_879_175, maxShortPrice: 46_676,
      longRisk: 0.9765, shortRisk: 0.9748, collectedAt: asOf
    })
    const read = await store.readMaxPain({ asset: 'btc', asOf, windowMs })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value[0]).toMatchObject({ range: '24h', maxLongPrice: 49_008, maxShortPrice: 46_676 })
  })

  it('读不到与确实没有分开：空表 empty，坏 asOf unavailable', async () => {
    const store = open()
    expect(await store.readNetPositionSeries({ asset: 'btc', asOf, windowMs })).toEqual({ state: 'empty' })
    expect(await store.readNetPositionSeries({ asset: 'btc', asOf: 'not-a-time', windowMs })).toEqual({ state: 'unavailable' })
  })

  it('prune：按桶整份删并报数，可重跑', async () => {
    const store = open()
    await store.upsertLiquidationBucket({ asset: 'btc', bucketMs, longUsd: 1, shortUsd: 2, collectedAt: asOf })
    const pruned = store.prune(bucketMs + 1)
    expect(pruned.buckets).toBeGreaterThan(0)
    expect(await store.readLiquidationBuckets({ asset: 'btc', asOf, windowMs })).toEqual({ state: 'empty' })
    expect(store.prune(bucketMs + 1)).toEqual({ buckets: 0 })
  })
})
