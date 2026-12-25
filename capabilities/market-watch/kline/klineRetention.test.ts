import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_RETENTION_DAYS,
  MARKET_KLINE_SOURCE_ID,
  createMarketCandlesStore,
  marketCandlesStoragePolicy,
  pruneMarketCandlesRetention
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-26T12:00:00Z')
const DAY = 86_400_000
const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

describe('六档 K 线保留期清理', () => {
  it('按 1m 30d / 5m 120d / 15m 180d / 1h 2y / 4h 5y 清理，1d 永久保留', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-kline-retention-'))
    dirs.push(dir)
    const file = join(dir, marketCandlesStoragePolicy.fileName)
    const store = createMarketCandlesStore(file)
    const intervals = Object.keys(MARKET_KLINE_RETENTION_DAYS) as (keyof typeof MARKET_KLINE_RETENTION_DAYS)[]
    const expected: Record<string, number | null> = {
      '1m': 30, '5m': 120, '15m': 180, '1h': 730, '4h': 1825, '1d': null
    }
    for (const interval of intervals) {
      expect(MARKET_KLINE_RETENTION_DAYS[interval]).toBe(expected[interval])
    }
    const oldCandles = intervals
      .filter(interval => expected[interval] !== null)
      .map(interval => {
        const intervalMs = MARKET_KLINE_INTERVAL_MS[interval]
        const openMs = NOW - ((expected[interval] as number) + 1) * DAY
        const aligned = Math.floor(openMs / intervalMs) * intervalMs
        return {
          symbol: 'BTCUSDT', interval, openMs: aligned, sourceId: MARKET_KLINE_SOURCE_ID,
          open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, observedAtMs: NOW
        }
      })
    const keptCandles = intervals.map(interval => {
      const intervalMs = MARKET_KLINE_INTERVAL_MS[interval]
      const aligned = Math.floor((NOW - 2 * DAY) / intervalMs) * intervalMs
      return {
        symbol: 'BTCUSDT', interval, openMs: aligned, sourceId: MARKET_KLINE_SOURCE_ID,
        open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, observedAtMs: NOW
      }
    })
    // 1d 的老数据也不删
    const oldDaily = {
      symbol: 'BTCUSDT', interval: '1d', openMs: Math.floor((NOW - 4000 * DAY) / DAY) * DAY,
      sourceId: MARKET_KLINE_SOURCE_ID, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10, observedAtMs: NOW
    }
    const all = [...oldCandles, ...keptCandles, oldDaily]
    store.appendClosed(all, NOW)
    store.close()

    const result = pruneMarketCandlesRetention({ dataDir: dir, nowMs: NOW })
    expect(result.state).toBe('completed')
    expect(result.deleted).toBe(oldCandles.length)

    const reopened = createMarketCandlesStore(file)
    for (const interval of intervals) {
      const rows = reopened.readRange('BTCUSDT', interval, 0, NOW).candles
      if (interval === '1d') expect(rows).toHaveLength(2)
      else expect(rows).toHaveLength(1)
    }
    reopened.close()
    const again = pruneMarketCandlesRetention({ dataDir: dir, nowMs: NOW })
    expect(again.deleted).toBe(0)
  })
})
