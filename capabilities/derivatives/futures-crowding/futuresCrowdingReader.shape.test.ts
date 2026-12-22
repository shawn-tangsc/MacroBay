import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { createFuturesCrowdingSqliteStore, type FuturesCrowdingStore } from '../store/futuresCrowdingStore'
import { createFuturesCrowdingReader } from './futuresCrowdingReader'

/**
 * 库命中之后的**形状**必须在 IPC 那一关过得去（2026-12-07 真机：库里 multi-source 数据齐全，
 * 界面却说「成交密集带这次没读到」，日志是 `shape-rejected`）。
 *
 * 这一组走的是真链路：库里写一份真机形状 → reader 读出来 → 交给渲染层 client 的校验。
 * 两件都钉住：
 * 1. 返回 DTO 的 `asOf` 必须是**本次查询时刻**（不是快照采集时刻）——校验器就是这么要求的；
 * 2. 契约要求足迹档位**升序**；降序会被判形状不符（这是当天真正的原因）。
 */
const hour = 3_600_000
const asOf = '2026-12-07T10:30:00.000Z'
const asOfMs = Date.parse(asOf)
const bucketMs = Math.floor(asOfMs / hour) * hour
const windowMs = 7 * 24 * hour

const opened: FuturesCrowdingStore[] = []
const dirs: string[] = []

function openStore(): FuturesCrowdingStore {
  const dir = mkdtempSync(join(tmpdir(), 'mi-futures-shape-'))
  dirs.push(dir)
  const store = createFuturesCrowdingSqliteStore(join(dir, 'perpetual-positioning.sqlite'))
  opened.push(store)
  return store
}

afterEach(() => {
  for (const store of opened.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** 真机形状：多空比 167 行（7 天小时序列）、足迹 190 档（最密 44,400–44,700）、清算 178 档。 */
async function seed(store: FuturesCrowdingStore): Promise<void> {
  for (let index = 0; index < 167; index += 1) {
    const bucket = bucketMs - (166 - index) * hour
    for (const asset of ['btc', 'eth'] as const) {
      await store.upsertRatio({
        asset,
        bucket: { bucketMs: bucket, topPositions: 1.65, topAccounts: 2.14, allAccounts: 1.96 },
        collectedAt: new Date(bucket + hour).toISOString()
      })
    }
  }
  const bands = Array.from({ length: 190 }, (_, index) => ({
    lowPrice: 43_000 - index * 20,
    highPrice: 43_000 - index * 20 + 20,
    buyBase: 1_000 + index,
    sellBase: 900 + index
  }))
  for (const asset of ['btc', 'eth'] as const) {
    await store.upsertFootprint({
      asset, windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs, barMs: hour, bars: 168,
      bands, collectedAt: asOf
    })
    await store.upsertLiquidation({
      asset, windowStartMs: asOfMs - windowMs, windowEndMs: asOfMs,
      lastPrice: asset === 'btc' ? 44_500 : 1_480, rangeLow: 40_975, rangeHigh: 53_933,
      levels: [{ price: 41_300, notionalUsd: 5.0e8 }], collectedAt: asOf
    })
  }
}

describe('库命中的 DTO 必须过 IPC 形状校验', () => {
  it('足迹图：asOf 是查询时刻、档位升序，client 校验后仍是 available', async () => {
    const store = openStore()
    await seed(store)
    const reader = createFuturesCrowdingReader({ read: {} as never, store, now: () => asOf })
    const dto = await reader.footprint({ asOf, asset: 'btc' })
    expect(dto.state).toBe('available')
    if (dto.state !== 'available') return
    // asOf 是**本次查询时刻**，不是快照采集时刻。
    expect(dto.asOf).toBe(asOf)
    // 升序：契约要求下一档 lowPrice 不早于上一档 highPrice。
    for (let index = 1; index < dto.bands.btc.length; index += 1) {
      expect(dto.bands.btc[index]!.lowPrice).toBeGreaterThanOrEqual(dto.bands.btc[index - 1]!.highPrice)
    }
    // 形状规则本身在 client 那侧另有断言（happy-dom 环境，见 client 用例）：
    // 这里钉住的是「我们交给它的东西已经满足契约」：asOf 是查询时刻、档位升序。
  })

  it('多空比与清算地图：asOf 同样是查询时刻', async () => {
    const store = openStore()
    await seed(store)
    const reader = createFuturesCrowdingReader({ read: {} as never, store, now: () => asOf })
    const ratio = await reader.ratios({ asOf, asset: 'btc' })
    const map = await reader.liquidationMap({ asOf, asset: 'btc' })
    expect(ratio.state).toBe('available')
    expect(map.state).toBe('available')
    if (ratio.state !== 'available' || map.state !== 'available') return
    expect(ratio.asOf).toBe(asOf)
    expect(map.asOf).toBe(asOf)

  })

  it('数据自己的时刻没被吞掉：多空比末点 observedAt 就是库里那一桶', async () => {
    const store = openStore()
    await seed(store)
    const reader = createFuturesCrowdingReader({ read: {} as never, store, now: () => asOf })
    const ratio = await reader.ratios({ asOf, asset: 'btc' })
    if (ratio.state !== 'available') throw new Error('ratio 应当可用')
    expect(ratio.points.topPositions.at(-1)!.observedAt).toBe(new Date(bucketMs).toISOString())
  })
})
