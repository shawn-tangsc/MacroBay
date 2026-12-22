import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createFuturesCrowdingSqliteStore, type FuturesCrowdingStore } from './futuresCrowdingStore'

/**
 * 落库口径（2026-12-07，用户拍板；架构师四条纠正已吸收）。
 *
 * 每一条都对着一个会真出事的形状：
 * - 多空比的桶是**源点时间戳**，同点重采不产生第二行；
 * - 足迹图/清算地图是**滚动 7 天全量快照**，同采集桶覆盖、必须带窗口起止；
 * - 回写按**采集时刻单调**，旧缓存盖不住新数；
 * - 档数变少时整份重写，不留孤儿档；删除按整份；
 * - 读不到 ≠ 确实没有（unavailable / empty 分开）。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'
const asOfMs = Date.parse(asOf)
const windowStartMs = asOfMs - 7 * 24 * hour

const opened: FuturesCrowdingStore[] = []
const dirs: string[] = []

function open(): FuturesCrowdingStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-futures-crowding-'))
  dirs.push(dir)
  const store = createFuturesCrowdingSqliteStore(join(dir, 'perpetual-positioning.sqlite'))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const ratioBucket = (topPositions: number, observedAt = '2026-12-07T10:00:00.000Z') => ({
  bucketMs: Date.parse(observedAt), topPositions, topAccounts: 2.1, allAccounts: 1.9
})

describe('合约拥挤度落库', () => {
  it('多空比：桶是源点时间戳，同点重采不产生第二行', async () => {
    const store = open()
    expect(await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })).toBe(true)
    // 后一次采集时刻更晚，覆盖同一行。
    expect(await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.35), collectedAt: '2026-12-07T10:31:00.000Z' })).toBe(true)
    const read = await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })
    expect(read).toMatchObject({ state: 'available', value: { topPositions: 1.35 } })
  })

  it('回写按采集时刻单调：更早的采集盖不住已有更晚的', async () => {
    const store = open()
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: '2026-12-07T10:31:00.000Z' })
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(9.9), collectedAt: '2026-12-07T10:20:00.000Z' })
    const read = await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })
    expect(read).toMatchObject({ state: 'available', value: { topPositions: 1.2 } })
  })

  it('写入拒绝非正值：0 或负的比值不进库，也不许坏值覆盖已有好行', async () => {
    const store = open()
    expect(await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(0), collectedAt: asOf })).toBe(false)
    expect(await store.upsertRatio({
      asset: 'btc', bucket: { ...ratioBucket(1.2), allAccounts: -1 }, collectedAt: asOf
    })).toBe(false)
    expect(await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })).toEqual({ state: 'empty' })

    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    expect(await store.upsertRatio({
      asset: 'btc', bucket: { ...ratioBucket(9.9), topAccounts: 0 }, collectedAt: '2026-12-07T10:31:00.000Z'
    })).toBe(false)
    expect(await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour }))
      .toMatchObject({ state: 'available', value: { topPositions: 1.2, topAccounts: 2.1 } })
  })

  it('库中已有的 0 值坏行读不出来：readRatioSeries 只返回三条都为正的完整桶', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mi-futures-crowding-dirty-'))
    dirs.push(dir)
    const file = join(dir, 'perpetual-positioning.sqlite')
    const store = createFuturesCrowdingSqliteStore(file)
    opened.push(store)
    const raw = openSqliteDatabase(file)
    const insert = raw.prepare(`insert into mi_futures_ratio_bucket
      (asset, bucket_ms, top_positions, top_accounts, all_accounts, collected_at) values (?, ?, ?, ?, ?, ?)`)
    insert.run('btc', asOfMs - hour, 1.6, 0, 1.9, asOf)
    insert.run('btc', asOfMs, 1.7, 2.2, 2.0, asOf)
    raw.close()

    const read = await store.readRatioSeries({ asset: 'btc', asOf, windowMs: 7 * 24 * hour })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value).toHaveLength(1)
    expect(read.value[0]).toMatchObject({ bucketMs: asOfMs, topPositions: 1.7, topAccounts: 2.2, allAccounts: 2.0 })
  })

  it('读不到与确实没有分开：空表是 empty，过期也是 empty，坏库才是 unavailable', async () => {
    const store = open()
    expect(await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })).toEqual({ state: 'empty' })
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    const later = new Date(asOfMs + 3 * hour).toISOString()
    expect(await store.readRatio({ asset: 'btc', asOf: later, maxAgeMs: 2 * hour })).toEqual({ state: 'empty' })
    // 坏 asOf 不是「没有数据」，是读不到。
    expect(await store.readRatio({ asset: 'btc', asOf: 'not-a-time', maxAgeMs: 2 * hour })).toEqual({ state: 'unavailable' })
  })

  it('足迹图快照：带窗口起止，同桶覆盖，档数变少不留孤儿档', async () => {
    const store = open()
    await store.upsertFootprint({
      asset: 'btc', windowStartMs, windowEndMs: asOfMs, barMs: hour, bars: 168, collectedAt: asOf,
      bands: [
        { lowPrice: 44_100, highPrice: 44_400, buyBase: 2_000, sellBase: 1_100 },
        { lowPrice: 44_400, highPrice: 44_700, buyBase: 66_000, sellBase: 66_361 }
      ]
    })
    await store.upsertFootprint({
      asset: 'btc', windowStartMs, windowEndMs: asOfMs, barMs: hour, bars: 168, collectedAt: '2026-12-07T10:31:00.000Z',
      bands: [{ lowPrice: 44_400, highPrice: 44_700, buyBase: 10, sellBase: 20 }]
    })
    const read = await store.readFootprint({ asset: 'btc', asOf, maxAgeMs: 2 * hour })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value.bands).toHaveLength(1)
    expect(read.value.bands[0]).toMatchObject({ lowPrice: 44_400, buyBase: 10 })
    expect(read.value.windowStartMs).toBe(windowStartMs)
  })

  it('清算地图快照：读回按价格升序，窗口起止随快照', async () => {
    const store = open()
    await store.upsertLiquidation({
      asset: 'eth', windowStartMs, windowEndMs: asOfMs, lastPrice: 47_927, rangeLow: 40_975, rangeHigh: 53_933, collectedAt: asOf,
      levels: [{ price: 1_450, notionalUsd: 1.0e8 }, { price: 1_400, notionalUsd: 5.0e8 }]
    })
    const read = await store.readLiquidation({ asset: 'eth', asOf, maxAgeMs: 2 * hour })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.value.levels.map((level) => level.price)).toEqual([1_400, 1_450])
  })

  it('prune：点表按桶删、快照按整份删，并报删了多少', async () => {
    const store = open()
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    await store.upsertFootprint({
      asset: 'btc', windowStartMs, windowEndMs: asOfMs, barMs: hour, bars: 168, collectedAt: asOf,
      bands: [{ lowPrice: 44_400, highPrice: 44_700, buyBase: 1, sellBase: 2 }]
    })
    const pruned = store.prune(asOfMs + hour)
    expect(pruned.ratioRows).toBeGreaterThan(0)
    expect(pruned.snapshotBuckets).toBeGreaterThan(0)
    expect(await store.readFootprint({ asset: 'btc', asOf, maxAgeMs: 2 * hour })).toEqual({ state: 'empty' })
    // 重跑幂等。
    expect(store.prune(asOfMs + hour)).toEqual({ ratioRows: 0, snapshotBuckets: 0 })
  })

  it('旧库缺列 -> unavailable，不是 empty（读不到 ≠ 确实没有）', async () => {
    // 造一个「上一版」的库：清算快照表没有 last_price / range_low / range_high，
    // 足迹图快照表没有 bar_ms / bars；并且里面**确实有一行**。
    const dir = mkdtempSync(join(tmpdir(), 'mi-futures-crowding-legacy-'))
    dirs.push(dir)
    const file = join(dir, 'perpetual-positioning.sqlite')
    const legacy = openSqliteDatabase(file)
    legacy.exec(`create table mi_futures_liquidation_snapshot (
      asset text not null, collected_bucket_ms integer not null,
      window_start_ms integer not null, window_end_ms integer not null,
      price real not null, notional_usd real not null,
      unit text not null, estimated integer not null, collected_at text not null,
      primary key (asset, collected_bucket_ms, price))`)
    legacy.prepare(`insert into mi_futures_liquidation_snapshot values (?, ?, ?, ?, ?, ?, 'usd', 1, ?)`)
      .run('eth', asOfMs, windowStartMs, asOfMs, 1_400, 5.0e8, asOf)
    legacy.close()

    const store = createFuturesCrowdingSqliteStore(file)
    opened.push(store)
    // 旧库这一版读不到：返回 unavailable，绝不是 empty（那会把「读不到」画成「没有数据」）。
    expect(await store.readLiquidation({ asset: 'eth', asOf, maxAgeMs: 2 * hour })).toEqual({ state: 'unavailable' })
    // 写也拒绝，不让这一版往旧表里塞一半的列。
    expect(await store.upsertLiquidation({
      asset: 'eth', windowStartMs, windowEndMs: asOfMs, lastPrice: 1_480, rangeLow: 1_278, rangeHigh: 1_678,
      levels: [{ price: 1_400, notionalUsd: 1 }], collectedAt: asOf
    })).toBe(false)
  })
})
