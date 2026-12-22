import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  MARKET_CANDLES_RETENTION_JOB_ID,
  createMarketCandlesStore,
  marketCandlesRetentionJobDefinitions,
  marketCandlesStoragePolicy,
  pruneMarketCandles5m,
  registerMarketCandlesRetentionJob,
  sourceOwnedJobDefinitions,
  syncSourceOwnedJobSchedules,
  type MarketCandle
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-22T15:00:00Z')
const DAY = 86_400_000
const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function dirAt(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mw-retain-'))
  dirs.push(dir)
  return dir
}

function candle(overrides: Partial<MarketCandle>): MarketCandle {
  return {
    symbol: 'AAPL', interval: '5m', openMs: NOW - DAY, sourceId: 'twelve-data-market',
    open: 100, high: 101, low: 99, close: 100, volume: 1000, observedAtMs: NOW,
    ...overrides
  }
}

describe('market candles 5m 保留期清理', () => {
  it('只删超过 120 天的 5m；1d 与较新的 5m 一行不动', () => {
    const dir = dirAt()
    const store = createMarketCandlesStore(join(dir, marketCandlesStoragePolicy.fileName))
    const old5m = NOW - 121 * DAY
    const new5m = NOW - 2 * DAY
    store.appendClosed([
      candle({ openMs: old5m }),
      candle({ openMs: new5m }),
      candle({ interval: '1d', openMs: old5m })
    ], NOW)
    store.close()

    const result = pruneMarketCandles5m({ dataDir: dir, nowMs: NOW })
    expect(result).toMatchObject({ state: 'completed', interval: '5m', deleted: 1 })
    expect(result.batches).toBe(1)

    const reopened = createMarketCandlesStore(join(dir, marketCandlesStoragePolicy.fileName))
    expect(reopened.readRange('AAPL', '5m', old5m, NOW).candles.map(c => c.openMs)).toEqual([new5m])
    expect(reopened.readRange('AAPL', '1d', old5m, NOW).candles).toHaveLength(1)
    reopened.close()
  })

  it('超过一批（256 行）时循环批删到清干净', () => {
    const dir = dirAt()
    const store = createMarketCandlesStore(join(dir, marketCandlesStoragePolicy.fileName))
    const old = NOW - 200 * DAY
    store.appendClosed(Array.from({ length: 300 }, (_, index) =>
      candle({ openMs: old + index * 5 * 60_000 })), NOW)
    store.close()

    const result = pruneMarketCandles5m({ dataDir: dir, nowMs: NOW })
    expect(result.deleted).toBe(300)
    expect(result.batches).toBe(2)
    expect(result.oldestKeptAtMs).toBeNull()
  })

  it('清理作业挂在 twelve-data-market 源下，源关掉就不留排期', () => {
    const owned = sourceOwnedJobDefinitions['twelve-data-market'] ?? []
    expect(owned.map(definition => definition.id)).toContain(MARKET_CANDLES_RETENTION_JOB_ID)
    expect(marketCandlesRetentionJobDefinitions()[0]).toMatchObject({
      id: MARKET_CANDLES_RETENTION_JOB_ID,
      capabilityId: 'market-watch',
      trigger: { kind: 'interval', intervalMs: 24 * 60 * 60 * 1000 }
    })

    const scheduled = new Map<string, unknown>()
    const runtime = {
      setSchedule: (definition: { id: string }) => { scheduled.set(definition.id, definition) },
      removeSchedule: (id: string) => { scheduled.delete(id) }
    } as never
    syncSourceOwnedJobSchedules({ jobRuntime: runtime, sourceId: 'twelve-data-market', enabled: true })
    expect(scheduled.has(MARKET_CANDLES_RETENTION_JOB_ID)).toBe(true)
    syncSourceOwnedJobSchedules({ jobRuntime: runtime, sourceId: 'twelve-data-market', enabled: false })
    expect(scheduled.has(MARKET_CANDLES_RETENTION_JOB_ID)).toBe(false)
  })

  it('handler 注册后跑一次清理确实删行', async () => {
    const dir = dirAt()
    const store = createMarketCandlesStore(join(dir, marketCandlesStoragePolicy.fileName))
    store.appendClosed([candle({ openMs: NOW - 130 * DAY })], NOW)
    store.close()
    let handler: (() => Promise<void>) | undefined
    registerMarketCandlesRetentionJob({
      registerHandler: (_id: string, fn: () => Promise<void>) => { handler = fn }
    } as never, {
      dataDir: () => dir,
      now: () => NOW
    })
    expect(handler).toBeDefined()
    await handler!()
    const reopened = createMarketCandlesStore(join(dir, marketCandlesStoragePolicy.fileName))
    expect(reopened.readRange('AAPL', '5m', 0, NOW).candles).toHaveLength(0)
    reopened.close()
  })
})
