import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  createMarketCandlesRateLimiter,
  createMarketCandlesStore,
  createPriceCandlesService,
  createTwelveDataCandlesClient,
  handleGetMarketQuote,
  handleGetPriceCandles,
  queryUsEquityQuote,
  setPriceCandlesToolAccess,
  createPriceCandlesAccess
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-22T15:00:00Z') // 10:00 ET
const dirs: string[] = []

afterEach(() => {
  setPriceCandlesToolAccess(undefined)
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function storeAt() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-eq-'))
  dirs.push(dir)
  return createMarketCandlesStore(join(dir, 'market-candles.sqlite'))
}

function bars5m(): unknown {
  return {
    meta: { symbol: 'AAPL', interval: '5min', exchange_timezone: 'America/New_York' },
    status: 'ok',
    values: [
      // 14:55 UTC = 09:55 ET，收盘 15:00 UTC，已收盘
      { datetime: '2026-12-22 14:55:00', open: '101', high: '103', low: '100', close: '102', volume: '500' },
      { datetime: '2026-12-22 14:50:00', open: '100', high: '102', low: '99', close: '101', volume: '400' },
      // 15:00 UTC = 10:00 ET，收盘 15:05 UTC，还在走：不许进表也不许返回
      { datetime: '2026-12-22 15:00:00', open: '102', high: '104', low: '101', close: '103', volume: '50' }
    ]
  }
}

describe('美股 5m K 线：按需缓存，未收盘那根不出现', () => {
  it('取回 5m 已收盘根，同一区间第二次提问不再外呼', async () => {
    const store = storeAt()
    let calls = 0
    const client = createTwelveDataCandlesClient({
      now: () => NOW,
      fetch: async () => { calls += 1; return { status: 200, body: bars5m() } }
    })
    const service = createPriceCandlesService({
      store, client, now: () => NOW, credential: () => 'k',
      limiter: createMarketCandlesRateLimiter({ store, now: () => NOW })
    })
    const range = { symbol: 'AAPL', interval: '5m', fromMs: NOW - 86_400_000, toMs: NOW }
    const first = await service.get(range)
    const second = await service.get(range)
    expect(first).toMatchObject({ state: 'available', symbol: 'AAPL', interval: '5m' })
    expect(first.candles.map(candle => candle.close)).toEqual([101, 102])
    expect(first.candles.every(candle => candle.interval === '5m')).toBe(true)
    expect(second.candles).toHaveLength(2)
    expect(calls).toBe(1)
    store.close()
  })

  it('5m 超过 7 个自然日回溯：before-retention，且不发请求', async () => {
    const store = storeAt()
    let calls = 0
    const client = createTwelveDataCandlesClient({
      now: () => NOW,
      fetch: async () => { calls += 1; return { status: 200, body: bars5m() } }
    })
    const service = createPriceCandlesService({
      store, client, now: () => NOW, credential: () => 'k',
      limiter: createMarketCandlesRateLimiter({ store, now: () => NOW })
    })
    const result = await service.get({ symbol: 'AAPL', interval: '5m', fromMs: NOW - 8 * 86_400_000, toMs: NOW })
    expect(result.failureCode).toBe('before-retention')
    expect(calls).toBe(0)
    store.close()
  })

  it('get_price_candles 工具把品种闭集扩到股票池、粒度加上 5m', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-eq-tool-'))
    dirs.push(dir)
    const access = createPriceCandlesAccess({
      dataDir: dir,
      now: () => NOW,
      profileStore: {
        resolveProfile: async () => ({ sourceId: 'twelve-data-market', enabled: true, credentialRef: 'twelve-data-market' })
      } as never,
      credentialStore: { getByRef: async () => ({ apiKey: 'k' }) } as never,
      fetch: async () => ({ status: 200, body: bars5m() })
    })
    setPriceCandlesToolAccess(access)
    const result = await handleGetPriceCandles({
      symbol: 'AAPL', interval: '5m',
      from: new Date(NOW - 86_400_000).toISOString(), to: new Date(NOW).toISOString()
    }) as Record<string, unknown>
    expect(result).toMatchObject({ state: 'available', symbol: 'AAPL', interval: '5m' })
    expect((result['candles'] as unknown[]).length).toBe(2)
  })
})

describe('get_market_quote：工具与公开读口走同一条链', () => {
  it('工具返回报价与时段；公开读口同一结果；池外说不属于这个池', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mw-eq-quote-'))
    dirs.push(dir)
    const access = createPriceCandlesAccess({
      dataDir: dir,
      now: () => NOW,
      profileStore: {
        resolveProfile: async () => ({ sourceId: 'twelve-data-market', enabled: true, credentialRef: 'twelve-data-market' })
      } as never,
      credentialStore: { getByRef: async () => ({ apiKey: 'k' }) } as never,
      fetch: async () => ({
        status: 200,
        body: {
          symbol: 'AAPL', currency: 'USD', last_quote_at: Math.floor((NOW - 60_000) / 1000),
          open: '100', high: '103', low: '99', close: '102', previous_close: '100', volume: '1000'
        }
      })
    })
    setPriceCandlesToolAccess(access)
    const viaTool = await handleGetMarketQuote({ symbol: 'AAPL' }) as Record<string, unknown>
    expect(viaTool).toMatchObject({ state: 'delayed', symbol: 'AAPL', session: 'regular' })
    expect((viaTool['quote'] as Record<string, unknown>)['price']).toBe(102)
    const viaPort = await queryUsEquityQuote('AAPL')
    expect(viaPort).toMatchObject({ symbol: 'AAPL', state: 'delayed' })
    const outside = await queryUsEquityQuote('IBM')
    expect(outside).toMatchObject({ state: 'unavailable', failureCode: 'symbol-not-in-pool' })
  })
})
