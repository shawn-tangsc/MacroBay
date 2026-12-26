import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  createCrossAssetStore, crossAssetStoragePolicy, marketWatchReadPorts,
  type ClosedBar
} from '@capabilities/market-watch'
import { configureMarketWatchRuntime } from '../analysis/marketStateSnapshot'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'
import { readIndexPriceSeries } from './indexPriceSeriesReads'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-26T00:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const FIVE_MIN = 5 * 60_000
const HOUR = 60 * 60_000
const DAY = 24 * HOUR
const tempDirs: string[] = []

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function qqqBar(openMs: number, close: number): ClosedBar {
  const text = (value: number) => String(value)
  return {
    symbol: 'QQQUSDT', barOpenMs: openMs, barEndMs: openMs + FIVE_MIN,
    open: text(close), high: text(close + 1), low: text(close - 1), close: text(close), volume: '2'
  }
}

function usTecBar(openMs: number, close: number): ClosedBar {
  const text = (value: number) => String(value)
  return {
    symbol: 'USTEC', barOpenMs: openMs, barEndMs: openMs + FIVE_MIN,
    open: text(close), high: text(close + 1), low: text(close - 1), close: text(close), volume: '0'
  }
}

/** 7 天窗口（含锚点）的 5m bar：k=0 收在 asOf-168h，k=2016 收在 asOf。 */
function threeWeeksBarsOf(build: (openMs: number, close: number) => ClosedBar): ClosedBar[] {
  const windowStartMs = AS_OF_MS - 7 * DAY
  return Array.from({ length: 2017 }, (_, k) =>
    build(windowStartMs - FIVE_MIN + k * FIVE_MIN, 100 + k * 0.1))
}

function wired(input: { proxy?: ClosedBar[]; real?: ClosedBar[] }): void {
  const dataDir = mkdtempSync(join(tmpdir(), 'mw-index-series-'))
  tempDirs.push(dataDir)
  const store = createCrossAssetStore(join(dataDir, crossAssetStoragePolicy.fileName))
  try {
    const append = (bars: readonly ClosedBar[]) => {
      let added = 0
      for (let index = 0; index < bars.length; index += 128) {
        const result = store.append({ bars: bars.slice(index, index + 128), observedAtMs: AS_OF_MS, origin: 'rest' })
        expect(['updated', 'unchanged']).toContain(result.state)
        added += result.added
      }
      return added
    }
    if (input.proxy !== undefined) expect(append(input.proxy)).toBe(input.proxy.length)
    if (input.real !== undefined) expect(append(input.real)).toBe(input.real.length)
  } finally {
    store.close()
  }
  configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))
}

describe('纳指价格级序列读口：只读已落库的跨资产 store', () => {
  it('有代理 bar 就用代理（QQQUSDT），标 proxy:true、源 binance-futures-positioning；7d 169 点', () => {
    wired({ proxy: threeWeeksBarsOf(qqqBar) })
    const reading = readIndexPriceSeries({ range: '7d', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading).toMatchObject({
      instrument: 'index', range: '7d', asOf: AS_OF, indexSource: 'proxy', proxy: true,
      symbol: 'QQQUSDT', sourceId: 'binance-futures-positioning'
    })
    expect(reading.points).toHaveLength(169)
    expect(reading.coverage).toEqual({ count: 169, expectedCount: 169, complete: true })
    expect(reading.points[0]).toMatchObject({ at: new Date(AS_OF_MS - 7 * DAY).toISOString(), close: 100 })
    expect(reading.points.at(-1)).toMatchObject({ at: AS_OF, close: 100 + 2016 * 0.1 })
    expect(reading.extremes?.high).toBeCloseTo(100 + 2016 * 0.1 + 1, 10)
    expect(reading.extremes?.low).toBe(99)
    expect(reading.points.every(point => point.volume === 2)).toBe(true)
  })

  it('24h：289 个 5m 点', () => {
    wired({ proxy: threeWeeksBarsOf(qqqBar) })
    const reading = readIndexPriceSeries({ range: '24h', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.points).toHaveLength(289)
    expect(reading.points[0]).toMatchObject({ at: new Date(AS_OF_MS - DAY).toISOString(), close: 100 + 6 * 288 * 0.1 })
    expect(reading.coverage).toEqual({ count: 289, expectedCount: 289, complete: true })
    expect(reading.indexSource).toBe('proxy')
  })

  it('代理没有 bar、真指数有 → 用 USTEC 并标 real（proxy:false），volume 为 null', () => {
    wired({ real: threeWeeksBarsOf(usTecBar) })
    const reading = readIndexPriceSeries({ range: '7d', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading).toMatchObject({
      indexSource: 'real', proxy: false, symbol: 'USTEC', sourceId: 'realmarketapi-market'
    })
    expect(reading.points).toHaveLength(169)
    expect(reading.points.every(point => point.volume === null)).toBe(true)
    expect(reading.extremes?.high).toBeCloseTo(100 + 2016 * 0.1 + 1, 10)
  })

  it('两腿都有时按历史口径选代理（同跨资产快照），真指数不顶掉代理', () => {
    wired({ proxy: threeWeeksBarsOf(qqqBar), real: threeWeeksBarsOf(usTecBar) })
    const reading = readIndexPriceSeries({ range: '7d', asOf: AS_OF })
    expect(reading.ok).toBe(true)
    if (!reading.ok) return
    expect(reading.indexSource).toBe('proxy')
    expect(reading.proxy).toBe(true)
  })

  it('两腿窗口内都没有 bar → index-level-series-unavailable（不拿收益曲线/别的东西顶）', () => {
    wired({})
    expect(readIndexPriceSeries({ range: '7d', asOf: AS_OF })).toMatchObject({
      ok: false, instrument: 'index', reason: 'index-level-series-unavailable'
    })
    // 只有 8 天前的老 bar（不在 7 天窗口里）也不算有
    const stale = Array.from({ length: 12 }, (_, k) =>
      qqqBar(AS_OF_MS - 10 * DAY + k * FIVE_MIN, 100 + k))
    const next = mkdtempSync(join(tmpdir(), 'mw-index-series-'))
    tempDirs.push(next)
    const store = createCrossAssetStore(join(next, crossAssetStoragePolicy.fileName))
    try {
      for (let index = 0; index < stale.length; index += 128) {
        store.append({ bars: stale.slice(index, index + 128), observedAtMs: AS_OF_MS, origin: 'rest' })
      }
    } finally { store.close() }
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir: next, asOf: AS_OF }))
    expect(readIndexPriceSeries({ range: '7d', asOf: AS_OF })).toMatchObject({
      ok: false, reason: 'index-level-series-unavailable'
    })
  })

  it('未接线 / 参数不合法各有具名原因；manifest 读口对象暴露 readIndexPriceSeries', () => {
    configureMarketWatchRuntime(undefined)
    expect(readIndexPriceSeries({ range: '7d', asOf: AS_OF })).toEqual({
      ok: false, instrument: 'index', range: '7d', asOf: AS_OF, reason: 'not-wired'
    })
    expect(readIndexPriceSeries({ range: '7d', asOf: 'not-a-time' })).toMatchObject({
      ok: false, reason: 'instrument-unsupported'
    })
    expect(readIndexPriceSeries({ range: '1h' as never, asOf: AS_OF })).toMatchObject({
      ok: false, reason: 'instrument-unsupported'
    })
    expect(marketWatchReadPorts).toMatchObject({ readIndexPriceSeries: expect.any(Function) })
  })

  it('同一份库连读两次结果一致（只读，不写库、不按本次时刻现造点）', () => {
    wired({ proxy: threeWeeksBarsOf(qqqBar) })
    const first = readIndexPriceSeries({ range: '7d', asOf: AS_OF })
    const second = readIndexPriceSeries({ range: '7d', asOf: AS_OF })
    expect(second).toEqual(first)
    expect(first.ok).toBe(true)
  })
})
