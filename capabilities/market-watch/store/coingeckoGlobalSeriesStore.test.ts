import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  coingeckoGlobalSeriesStoragePolicy, createCoingeckoGlobalSeriesStore
} from '@capabilities/market-watch'

const tempDirs: string[] = []
const MINUTE = 60_000
const DAY = 24 * 60 * 60 * 1000
const T = Date.parse('2026-12-27T12:00:00.000Z')

function newStore() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-coingecko-'))
  tempDirs.push(dir)
  return createCoingeckoGlobalSeriesStore(join(dir, coingeckoGlobalSeriesStoragePolicy.fileName))
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const observation = (observedAtMs: number, overrides: Partial<{
  totalMarketCapUsd: number | null
  btcDominancePct: number | null
  marketCapChange24hPct: number | null
}> = {}) => ({
  observedAtMs,
  totalMarketCapUsd: 2_820_000_000_000,
  btcDominancePct: 55.28,
  marketCapChange24hPct: -1.5,
  ...overrides
})

describe('CoinGecko 全球序列 store：一行一次采集、幂等、7 天保留', () => {
  it('写一行读回一行（数值不丢精度）；闭区间按 at 升序', () => {
    const store = newStore()
    try {
      const first = T - 20 * MINUTE
      const second = T - 10 * MINUTE
      expect(store.record({ ...observation(first), fetchedAtMs: T })).toMatchObject({ state: 'stored', added: 1 })
      expect(store.record({ ...observation(second), fetchedAtMs: T })).toMatchObject({ state: 'stored', added: 1 })
      expect(store.readSeries({ fromMs: first, toMs: second })).toEqual([
        { observedAtMs: first, totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: 55.28, marketCapChange24hPct: -1.5, fetchedAtMs: T },
        { observedAtMs: second, totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: 55.28, marketCapChange24hPct: -1.5, fetchedAtMs: T }
      ])
      // 区间端点是闭的
      expect(store.readSeries({ fromMs: second, toMs: second })).toHaveLength(1)
      expect(store.readSeries({ fromMs: first, toMs: first })).toHaveLength(1)
    } finally { store.close() }
  })

  it('同一 observed_at 重复到达：unchanged、不覆盖先到的那行（幂等）', () => {
    const store = newStore()
    try {
      const at = T - MINUTE
      expect(store.record({ ...observation(at), fetchedAtMs: T })).toMatchObject({ state: 'stored', added: 1 })
      expect(store.record({ ...observation(at, { totalMarketCapUsd: 9 }), fetchedAtMs: T + 1000 }))
        .toMatchObject({ state: 'unchanged', added: 0 })
      expect(store.readSeries({ fromMs: at, toMs: at })).toEqual([
        { observedAtMs: at, totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: 55.28, marketCapChange24hPct: -1.5, fetchedAtMs: T }
      ])
    } finally { store.close() }
  })

  it('缺字段写 NULL 不写 0：24h 变化/市占率缺失都照实留空', () => {
    const store = newStore()
    try {
      const at = T - MINUTE
      store.record({ ...observation(at, { btcDominancePct: null, marketCapChange24hPct: null }), fetchedAtMs: T })
      const [point] = store.readSeries({ fromMs: at, toMs: at })
      expect(point).toMatchObject({ totalMarketCapUsd: 2_820_000_000_000, btcDominancePct: null, marketCapChange24hPct: null })
    } finally { store.close() }
  })

  it('非法输入拒绝落库：总市值 ≤0、市占率越界、时刻非法都是 invalid-input', () => {
    const store = newStore()
    try {
      const at = T - MINUTE
      expect(store.record({ ...observation(at, { totalMarketCapUsd: 0 }), fetchedAtMs: T }))
        .toMatchObject({ state: 'invalid-input', added: 0 })
      expect(store.record({ ...observation(at, { btcDominancePct: 101 }), fetchedAtMs: T }))
        .toMatchObject({ state: 'invalid-input', added: 0 })
      expect(store.record({ ...observation(at), fetchedAtMs: -1 }))
        .toMatchObject({ state: 'invalid-input', added: 0 })
      expect(store.record({ ...observation(-5), fetchedAtMs: T }))
        .toMatchObject({ state: 'invalid-input', added: 0 })
      expect(store.readSeries({ fromMs: 0, toMs: T })).toEqual([])
    } finally { store.close() }
  })

  it('保留 7 天：写入时清掉早于 now−7d 的行；观测本身过期则不落库（expired）', () => {
    const store = newStore()
    try {
      expect(coingeckoGlobalSeriesStoragePolicy.retentionMs).toBe(7 * DAY)
      const old = T - 8 * DAY
      expect(store.record({ ...observation(old), fetchedAtMs: T })).toMatchObject({ state: 'expired', added: 0 })
      expect(store.readSeries({ fromMs: 0, toMs: T })).toEqual([])

      const kept = T - 6 * DAY
      expect(store.record({ ...observation(kept), fetchedAtMs: T })).toMatchObject({ state: 'stored', added: 1 })
      expect(store.readSeries({ fromMs: 0, toMs: T })).toHaveLength(1)
      // 8 天后的一笔写入把 7 天前的那行清掉
      const later = T + 8 * DAY
      const result = store.record({ ...observation(later), fetchedAtMs: later })
      expect(result).toMatchObject({ state: 'stored', added: 1 })
      expect(result.pruned).toBe(1)
      expect(store.readSeries({ fromMs: 0, toMs: later + 1 })).toEqual([
        expect.objectContaining({ observedAtMs: later })
      ])
    } finally { store.close() }
  })

  it('重开库数据还在；读区间非法抛 invalid-query', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-coingecko-'))
    tempDirs.push(dir)
    const file = join(dir, coingeckoGlobalSeriesStoragePolicy.fileName)
    const at = T - MINUTE
    const first = createCoingeckoGlobalSeriesStore(file)
    try {
      first.record({ ...observation(at), fetchedAtMs: T })
      expect(() => first.readSeries({ fromMs: 10, toMs: 5 })).toThrow('invalid-query')
    } finally { first.close() }
    const reopened = createCoingeckoGlobalSeriesStore(file)
    try {
      expect(reopened.readSeries({ fromMs: 0, toMs: T })).toEqual([
        expect.objectContaining({ observedAtMs: at, totalMarketCapUsd: 2_820_000_000_000 })
      ])
    } finally { reopened.close() }
  })
})
