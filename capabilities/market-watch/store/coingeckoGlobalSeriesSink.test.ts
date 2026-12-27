import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  coingeckoGlobalObservationOf, coingeckoGlobalSeriesStoragePolicy,
  createCoingeckoGlobalSeriesSink, createCoingeckoGlobalSeriesStore
} from '@capabilities/market-watch'

const T = Date.parse('2026-12-27T12:00:00.000Z')
const MINUTE = 60_000
const DAY = 24 * 60 * 60 * 1000
const OBSERVED = T - MINUTE
const tempDirs: string[] = []

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function payloadOf(input: Readonly<{
  updatedAtMs: number
  total?: number | null
  dominance?: number | null
  change24h?: number | null
}>): string {
  return JSON.stringify({
    data: {
      updated_at: Math.floor(input.updatedAtMs / 1000),
      ...(input.total === null ? {} : { total_market_cap: { usd: input.total ?? 2_820_000_000_000 } }),
      ...(input.dominance === null ? {} : { market_cap_percentage: { btc: input.dominance ?? 55.28 } }),
      ...(input.change24h === null ? {} : { market_cap_change_percentage_24h_usd: input.change24h ?? -1.5 })
    }
  })
}

function tempStore() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-coingecko-sink-'))
  tempDirs.push(dir)
  return createCoingeckoGlobalSeriesStore(join(dir, coingeckoGlobalSeriesStoragePolicy.fileName))
}

describe('CoinGecko 全球序列写入 sink（onMetricWindow 一行分发）', () => {
  it('coingecko-market 的采集原文 → 写一行（observed_at 来自 updated_at，fetched_at 来自 now）', () => {
    const store = tempStore()
    try {
      const sink = createCoingeckoGlobalSeriesSink({ store, now: () => T })
      const write = sink({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: OBSERVED }) })
      expect(write).toEqual({ state: 'stored', added: 1, pruned: 0 })
      expect(store.readSeries({ fromMs: OBSERVED, toMs: OBSERVED })).toEqual([{
        observedAtMs: OBSERVED,
        totalMarketCapUsd: 2_820_000_000_000,
        btcDominancePct: 55.28,
        marketCapChange24hPct: -1.5,
        fetchedAtMs: T
      }])
    } finally { store.close() }
  })

  it('同一份原文再来一次 → unchanged（幂等，不多写行）', () => {
    const store = tempStore()
    try {
      const sink = createCoingeckoGlobalSeriesSink({ store, now: () => T })
      const body = payloadOf({ updatedAtMs: OBSERVED })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: body })).toMatchObject({ state: 'stored', added: 1 })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: body })).toMatchObject({ state: 'unchanged', added: 0 })
      expect(store.readSeries({ fromMs: 0, toMs: T })).toHaveLength(1)
    } finally { store.close() }
  })

  it('别的源 / 空正文 / 认不出的载荷：skipped 或 unrecognized，不写行、不抛', () => {
    const store = tempStore()
    try {
      const calls = vi.fn()
      const sink = createCoingeckoGlobalSeriesSink({
        store: { record: (input) => { calls(input); return store.record(input) } },
        now: () => T
      })
      const body = payloadOf({ updatedAtMs: OBSERVED })
      expect(sink({ sourceId: 'binance-spot-market', payloadBody: body })).toEqual({ state: 'skipped', added: 0, pruned: 0 })
      expect(sink({ sourceId: 'coingecko-market' })).toEqual({ state: 'skipped', added: 0, pruned: 0 })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: '' })).toEqual({ state: 'skipped', added: 0, pruned: 0 })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: 'not-json' })).toEqual({ state: 'unrecognized', added: 0, pruned: 0 })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: JSON.stringify({ data: { total_market_cap: { usd: 5 } } }) }))
        .toEqual({ state: 'unrecognized', added: 0, pruned: 0 })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: JSON.stringify({ data: { updated_at: 1791983819 } }) }))
        .toEqual({ state: 'unrecognized', added: 0, pruned: 0 })
      expect(calls).not.toHaveBeenCalled()
      expect(store.readSeries({ fromMs: 0, toMs: T })).toEqual([])
    } finally { store.close() }
  })

  it('缺字段写 NULL 不写 0；越界值（总市值 0 / 市占率 101）也当缺，全缺则不写行', () => {
    const store = tempStore()
    try {
      const sink = createCoingeckoGlobalSeriesSink({ store, now: () => T })
      expect(sink({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: OBSERVED, dominance: null, change24h: null }) }))
        .toMatchObject({ state: 'stored' })
      expect(store.readSeries({ fromMs: OBSERVED, toMs: OBSERVED })[0]).toMatchObject({
        totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: null, marketCapChange24hPct: null
      })

      const later = OBSERVED + 10 * MINUTE
      expect(sink({
        sourceId: 'coingecko-market',
        payloadBody: payloadOf({ updatedAtMs: later, total: 0, dominance: 101, change24h: null })
      })).toEqual({ state: 'skipped', added: 0, pruned: 0 })
      expect(store.readSeries({ fromMs: later, toMs: later })).toEqual([])
      expect(coingeckoGlobalObservationOf(payloadOf({ updatedAtMs: later, total: 0, dominance: 101, change24h: null })))
        .toEqual({ observedAtMs: later, totalMarketCapUsd: null, btcDominancePct: null, marketCapChange24hPct: null })
    } finally { store.close() }
  })

  it('观察时刻早于 7 天保留期 → expired，不落库', () => {
    const store = tempStore()
    try {
      const sink = createCoingeckoGlobalSeriesSink({ store, now: () => T })
      const old = T - 8 * DAY
      expect(sink({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: old }) }))
        .toMatchObject({ state: 'expired', added: 0 })
      expect(store.readSeries({ fromMs: 0, toMs: T })).toEqual([])
    } finally { store.close() }
  })

  it('store 不在 / 写失败：记日志并 skipped，不向采集抛错', () => {
    const logs: Array<{ event: string; fields: Record<string, unknown> }> = []
    const log = (event: string, fields: Record<string, unknown>) => { logs.push({ event, fields }) }
    // 不接运行期、不给 storeOf → store-unavailable
    const noStore = createCoingeckoGlobalSeriesSink({ storeOf: () => undefined, log, now: () => T })
    expect(noStore({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: OBSERVED }) }))
      .toEqual({ state: 'skipped', added: 0, pruned: 0 })
    expect(logs.map(entry => entry.event)).toContain('store-unavailable')

    const throwing = createCoingeckoGlobalSeriesSink({
      store: { record: () => { throw new Error('disk full') } }, log, now: () => T
    })
    expect(() => throwing({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: OBSERVED }) })).not.toThrow()
    expect(throwing({ sourceId: 'coingecko-market', payloadBody: payloadOf({ updatedAtMs: OBSERVED }) }))
      .toEqual({ state: 'skipped', added: 0, pruned: 0 })
    expect(logs.some(entry => entry.event === 'write-failed' && entry.fields.reason === 'disk full')).toBe(true)
  })
})
