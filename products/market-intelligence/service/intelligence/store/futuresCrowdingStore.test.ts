import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createFuturesCrowdingSqliteStore, type FuturesCrowdingStore } from './futuresCrowdingStore'

/**
 * 三张表的落库口径（2026-12-07，用户拍板）。
 *
 * 每一组都对着一个会真出事的形状：同桶重跑不能多出一行（否则最粗带会把两轮数据叠加）、
 * 档数变少时必须整桶重写（否则上一轮的孤儿档还在）、读侧只在「够新」时命中（否则界面会画旧图）。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'
const asOfMs = Date.parse(asOf)
const bucketMs = Math.floor(asOfMs / hour) * hour

const opened: FuturesCrowdingStore[] = []
const dirs: string[] = []

function open(): FuturesCrowdingStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-futures-crowding-'))
  dirs.push(dir)
  const store = createFuturesCrowdingSqliteStore(join(dir, 'futures-crowding.sqlite'))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const ratioBucket = (topPositions: number) => ({
  bucketMs, observedAt: '2026-12-07T10:00:00.000Z', topPositions, topAccounts: 2.1, allAccounts: 1.9
})

describe('合约拥挤度落库', () => {
  it('多空比：同桶重跑覆盖同一行，读回来的就是最后那次', async () => {
    const store = open()
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.35), collectedAt: asOf })
    const read = await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })
    expect(read).toMatchObject({ bucketMs, topPositions: 1.35 })
  })

  it('读侧只在「够新」时命中：过期的桶读不到，界面才会去现取', async () => {
    const store = open()
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    expect(await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })).toBeDefined()
    // 三小时后的读数：这个桶已经过期。
    const later = new Date(asOfMs + 3 * hour).toISOString()
    expect(await store.readRatio({ asset: 'btc', asOf: later, maxAgeMs: 2 * hour })).toBeUndefined()
  })

  it('足迹图：整桶重写，档数变少时不留上一轮的孤儿档', async () => {
    const store = open()
    await store.upsertFootprint({
      asset: 'btc',
      bucket: {
        bucketMs,
        collectedAt: asOf,
        bands: [
          { lowPrice: 44_100, highPrice: 44_400, buyBase: 2_000, sellBase: 1_100 },
          { lowPrice: 44_400, highPrice: 44_700, buyBase: 66_000, sellBase: 66_361 }
        ]
      }
    })
    await store.upsertFootprint({
      asset: 'btc',
      bucket: { bucketMs, collectedAt: asOf, bands: [{ lowPrice: 44_400, highPrice: 44_700, buyBase: 10, sellBase: 20 }] }
    })
    const read = await store.readFootprint({ asset: 'btc', asOf, maxAgeMs: 2 * hour })
    expect(read?.bands).toHaveLength(1)
    expect(read?.bands[0]).toMatchObject({ lowPrice: 44_400, buyBase: 10 })
  })

  it('清算地图：读回来仍是「估算」与美元，不会被说成事实', async () => {
    const store = open()
    await store.upsertLiquidation({
      asset: 'eth',
      bucket: {
        bucketMs, collectedAt: asOf, unit: 'usd', estimated: true,
        levels: [{ price: 1_400, notionalUsd: 5.0e8 }, { price: 1_450, notionalUsd: 1.0e8 }]
      }
    })
    const read = await store.readLiquidation({ asset: 'eth', asOf, maxAgeMs: 2 * hour })
    expect(read?.estimated).toBe(true)
    expect(read?.unit).toBe('usd')
    // 升序读回来：画图要按价格排。
    expect(read?.levels.map((level) => level.price)).toEqual([1_400, 1_450])
  })

  it('保留期：prune 只删更老的桶，可重跑', async () => {
    const store = open()
    await store.upsertRatio({ asset: 'btc', bucket: ratioBucket(1.2), collectedAt: asOf })
    store.prune(bucketMs + 1)
    expect(await store.readRatio({ asset: 'btc', asOf, maxAgeMs: 2 * hour })).toBeUndefined()
    // 重跑不抛错。
    expect(() => store.prune(bucketMs + 1)).not.toThrow()
  })
})
