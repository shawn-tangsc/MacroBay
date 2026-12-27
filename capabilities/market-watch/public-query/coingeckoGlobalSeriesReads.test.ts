import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  coingeckoGlobalSeriesStoragePolicy, createCoingeckoGlobalSeriesStore,
  marketWatchMetricWindowSink, marketWatchReadPorts, queryCoingeckoGlobalSeries
} from '@capabilities/market-watch'
import { configureMarketWatchRuntime } from '../analysis/marketStateSnapshot'
import { unifiedRuntimePorts } from '../analysis/__fixtures__/unifiedRuntimePorts'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-27T14:00:00.000Z'
const AS_OF_MS = Date.parse(AS_OF)
const BASE = Date.parse('2026-12-27T12:00:00.000Z')
const MINUTE = 60_000
const tempDirs: string[] = []

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

type SeedPoint = Readonly<{
  atMs: number
  total: number | null
  dominance: number | null
  change24h: number | null
}>

function seedRuntime(points: readonly SeedPoint[]): { dataDir: string; file: string } {
  const dataDir = mkdtempSync(join(tmpdir(), 'mw-coingecko-reads-'))
  tempDirs.push(dataDir)
  const file = join(dataDir, coingeckoGlobalSeriesStoragePolicy.fileName)
  const store = createCoingeckoGlobalSeriesStore(file)
  try {
    for (const point of points) {
      const write = store.record({
        observedAtMs: point.atMs,
        totalMarketCapUsd: point.total,
        btcDominancePct: point.dominance,
        marketCapChange24hPct: point.change24h,
        fetchedAtMs: AS_OF_MS
      })
      expect(['stored', 'unchanged']).toContain(write.state)
    }
  } finally {
    store.close()
  }
  configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))
  return { dataDir, file }
}

const defaultPoints: readonly SeedPoint[] = [
  { atMs: BASE, total: 2_800_000_000_000, dominance: 55.1, change24h: -1.2 },
  { atMs: BASE + 10 * MINUTE, total: 2_810_000_000_000, dominance: 55.2, change24h: -0.9 },
  { atMs: BASE + 20 * MINUTE, total: 2_820_000_000_000, dominance: 55.28, change24h: -1.5 }
]

describe('CoinGecko 全球序列读口：三态分开、时间窗闭区间、按 at 升序', () => {
  it('manifest 读口对象暴露 queryCoingeckoGlobalSeries', () => {
    expect(marketWatchReadPorts).toMatchObject({ queryCoingeckoGlobalSeries: expect.any(Function) })
  })

  it('available：窗内点按 at 升序返回，ISO 时刻 + 两项读数 + 可选源字段；缺字段是 null', () => {
    const { dataDir } = seedRuntime([
      ...defaultPoints,
      { atMs: BASE + 30 * MINUTE, total: 2_825_000_000_000, dominance: null, change24h: null }
    ])
    void dataDir
    const result = queryCoingeckoGlobalSeries({ from: BASE, to: BASE + 30 * MINUTE })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.sourceId).toBe('coingecko-market')
    expect(result.points).toEqual([
      { at: new Date(BASE).toISOString(), totalMarketCapUsd: 2_800_000_000_000, btcDominancePct: 55.1, marketCapChange24hPct: -1.2 },
      { at: new Date(BASE + 10 * MINUTE).toISOString(), totalMarketCapUsd: 2_810_000_000_000, btcDominancePct: 55.2, marketCapChange24hPct: -0.9 },
      { at: new Date(BASE + 20 * MINUTE).toISOString(), totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: 55.28, marketCapChange24hPct: -1.5 },
      { at: new Date(BASE + 30 * MINUTE).toISOString(), totalMarketCapUsd: 2_825_000_000_000, btcDominancePct: null, marketCapChange24hPct: null }
    ])
  })

  it('时窗过滤是闭区间：只给窗内的点；窗内确实没有 → empty + points []（不是 unavailable）', () => {
    seedRuntime(defaultPoints)
    const narrow = queryCoingeckoGlobalSeries({ from: BASE + 10 * MINUTE, to: BASE + 20 * MINUTE })
    expect(narrow.state).toBe('available')
    if (narrow.state === 'available') expect(narrow.points).toHaveLength(2)

    const before = queryCoingeckoGlobalSeries({ from: BASE - 60 * MINUTE, to: BASE - MINUTE })
    expect(before).toEqual({ state: 'empty', sourceId: 'coingecko-market', points: [] })
  })

  it('from/to 接受 ISO 字符串或毫秒；非法窗口 unavailable invalid-query', () => {
    seedRuntime(defaultPoints)
    const numeric = queryCoingeckoGlobalSeries({ from: BASE, to: BASE + 15 * MINUTE })
    expect(numeric.state).toBe('available')
    if (numeric.state === 'available') expect(numeric.points.map(p => p.at)).toEqual([
      new Date(BASE).toISOString(), new Date(BASE + 10 * MINUTE).toISOString()
    ])
    expect(queryCoingeckoGlobalSeries({ from: BASE + 10, to: BASE })).toEqual({
      state: 'unavailable', sourceId: 'coingecko-market', reason: 'invalid-query'
    })
    expect(queryCoingeckoGlobalSeries({ from: 'not-a-time', to: AS_OF })).toMatchObject({ state: 'unavailable', reason: 'invalid-query' })
    expect(queryCoingeckoGlobalSeries({ from: -1, to: AS_OF })).toMatchObject({ state: 'unavailable', reason: 'invalid-query' })
  })

  it('未接线 → unavailable not-wired（与 empty 分开）', () => {
    configureMarketWatchRuntime(undefined)
    expect(queryCoingeckoGlobalSeries({ from: BASE, to: AS_OF })).toEqual({
      state: 'unavailable', sourceId: 'coingecko-market', reason: 'not-wired'
    })
  })

  it('库读不了 → unavailable storage-unavailable（不是 empty）', () => {
    const { file } = seedRuntime(defaultPoints)
    // 先让读口把库打开并缓存住，再把表删掉模拟存储损坏
    expect(queryCoingeckoGlobalSeries({ from: BASE, to: AS_OF }).state).toBe('available')
    const raw = new DatabaseSync(file)
    try { raw.exec('drop table coingecko_global_points') } finally { raw.close() }
    expect(queryCoingeckoGlobalSeries({ from: BASE, to: AS_OF })).toEqual({
      state: 'unavailable', sourceId: 'coingecko-market', reason: 'storage-unavailable'
    })
  })

  it('运行期 sink（onMetricWindow 那一行）：coingecko-market 原文写进运行期建好的序列库并能读回', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-coingecko-sink-runtime-'))
    tempDirs.push(dataDir)
    configureMarketWatchRuntime(unifiedRuntimePorts({ dataDir, asOf: AS_OF }))
    const nowMs = Date.now()
    const updatedAtSec = Math.floor(nowMs / 1000)
    const observedMs = updatedAtSec * 1000
    const payload = JSON.stringify({
      data: {
        updated_at: updatedAtSec,
        total_market_cap: { usd: 2_850_000_000_000 },
        market_cap_change_percentage_24h_usd: 0.42,
        market_cap_percentage: { btc: 54.9 }
      }
    })
    expect(marketWatchMetricWindowSink({ sourceId: 'coingecko-market', payloadBody: payload }))
      .toMatchObject({ state: 'stored', added: 1 })

    const read = queryCoingeckoGlobalSeries({ from: observedMs - MINUTE, to: observedMs + MINUTE })
    expect(read.state).toBe('available')
    if (read.state !== 'available') return
    expect(read.points).toEqual([{
      at: new Date(observedMs).toISOString(),
      totalMarketCapUsd: 2_850_000_000_000,
      btcDominancePct: 54.9,
      marketCapChange24hPct: 0.42
    }])
  })
})
