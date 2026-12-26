import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  MARKET_KLINE_SOURCE_ID,
  createMarketCandlesStore,
  createMarketKlineQueryService,
  type KlineQuote
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-26T12:35:30Z')
const I5 = 5 * 60_000
const DAY = 86_400_000
/** 12:30 UTC：NOW 12:35:30 之前最近一根已收盘 5m bar 的开盘。 */
const aligned5 = Math.floor(NOW / I5) * I5 - I5
const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function storeAt() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-kline-query-'))
  dirs.push(dir)
  return createMarketCandlesStore(join(dir, 'market-candles.sqlite'))
}

const bar = (openMs: number, close: number, interval = '5m', symbol = 'BTCUSDT') => ({
  symbol, interval, openMs, sourceId: MARKET_KLINE_SOURCE_ID,
  open: close - 1, high: close + 1, low: close - 2, close, volume: 100, observedAtMs: NOW - 1000
})

const quoteOk: KlineQuote = { state: 'available', price: 50123.45, atMs: NOW - 1000, sourceId: MARKET_KLINE_SOURCE_ID }

function queryWith(
  store: ReturnType<typeof createMarketCandlesStore>,
  quote: KlineQuote = quoteOk,
  extra: {
    formingReader?: (symbol: string, interval: string) => Promise<import('@capabilities/market-watch').KlineForming | undefined>
    now?: () => number
  } = {}
) {
  return createMarketKlineQueryService({
    store,
    now: extra.now ?? (() => NOW),
    quoteReader: async () => quote,
    ...(extra.formingReader === undefined ? {} : { formingReader: extra.formingReader })
  })
}

describe('K 线读口：本地已收盘六档、覆盖、断档与截止', () => {
  it('返回区间内已收盘 bar、lastClosed、nextCloseMs 与 coverage/gaps；未来 bar 不返回', async () => {
    const store = storeAt()
    store.appendClosed([
      bar(aligned5 - 6 * I5, 100),
      bar(aligned5 - 5 * I5, 101),
      // 中间缺 12:10 与 12:15 两根
      bar(aligned5 - 2 * I5, 104),
      bar(aligned5 - I5, 105),
      bar(aligned5, 106),
      // 当前未收盘，不许返回
      bar(aligned5 + I5, 999)
    ], NOW)
    store.close()
    const reopened = createMarketCandlesStore(join(dirs[dirs.length - 1]!, 'market-candles.sqlite'))
    const result = await queryWith(reopened).query({
      symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5 - 6 * I5, toMs: aligned5 + I5
    })
    expect(result.state).toBe('available')
    expect(result.symbol).toBe('BTCUSDT')
    expect(result.interval).toBe('5m')
    expect(result.retentionDays).toBe(120)
    expect(result.bars.map(item => item.openMs)).toEqual([
      aligned5 - 6 * I5, aligned5 - 5 * I5, aligned5 - 2 * I5, aligned5 - I5, aligned5
    ])
    expect(result.bars[0]).toMatchObject({
      openMs: aligned5 - 6 * I5,
      closeMs: aligned5 - 5 * I5,
      close: 100,
      sourceId: MARKET_KLINE_SOURCE_ID
    })
    expect(result.lastClosed).toMatchObject({
      openMs: aligned5, closeMs: aligned5 + I5, close: 106,
      sourceId: MARKET_KLINE_SOURCE_ID, observedAtMs: NOW - 1000
    })
    expect(result.nextCloseMs).toBe(aligned5 + 2 * I5)
    expect(result.coverage.expectedBars).toBe(7)
    expect(result.coverage.presentBars).toBe(5)
    expect(result.gaps).toEqual([{ fromMs: aligned5 - 4 * I5, toMs: aligned5 - 2 * I5, missingBars: 2 }])
    expect(result.quote).toMatchObject(quoteOk)
    reopened.close()
  })

  it('前导缺失不算中间断档；整段按时段日历对齐', async () => {
    const store = storeAt()
    store.appendClosed([bar(aligned5, 100), bar(aligned5 - I5, 101)], NOW)
    const result = await queryWith(store).query({
      symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5 - 2 * I5, toMs: aligned5 + I5
    })
    expect(result.state).toBe('available')
    expect(result.coverage.expectedBars).toBe(3)
    expect(result.coverage.presentBars).toBe(2)
    expect(result.gaps).toEqual([])
    store.close()
  })

  it('整段早于保留期 → empty + before-retention；部分跨保留期 → 返回可画部分 + caveat', async () => {
    const store = storeAt()
    const cutoff = NOW - 120 * DAY
    const inside = Math.ceil(cutoff / I5) * I5
    store.appendClosed([bar(inside, 100), bar(inside + I5, 101)], NOW)
    const old = await queryWith(store).query({
      symbol: 'BTCUSDT', interval: '5m', fromMs: NOW - 130 * DAY, toMs: NOW - 122 * DAY
    })
    expect(old).toMatchObject({ state: 'empty', failureCode: 'before-retention', bars: [] })
    const partial = await queryWith(store).query({
      symbol: 'BTCUSDT', interval: '5m', fromMs: NOW - 121 * DAY, toMs: inside + 3 * I5
    })
    expect(partial.state).toBe('available')
    expect(partial.bars.map(item => item.openMs)).toEqual([inside, inside + I5])
    expect(partial.caveats).toContain('retention-clipped')
    store.close()
  })

  it('1d 日界固定 UTC、不删；nextCloseMs 指向下一个 UTC 零点收盘', async () => {
    const store = storeAt()
    const dec24 = Date.UTC(2026, 11, 24)
    const dec25 = Date.UTC(2026, 11, 25)
    store.appendClosed([
      bar(dec24, 100, '1d'),
      bar(dec25, 101, '1d'),
      bar(Date.UTC(2026, 11, 26), 102, '1d')
    ], NOW)
    const result = await queryWith(store).query({
      symbol: 'BTCUSDT', interval: '1d', fromMs: dec24, toMs: Date.UTC(2026, 11, 27)
    })
    expect(result.retentionDays).toBeNull()
    expect(result.bars.map(item => item.openMs)).toEqual([dec24, dec25])
    expect(result.lastClosed?.openMs).toBe(dec25)
    expect(result.nextCloseMs).toBe(Date.UTC(2026, 11, 27))
    store.close()
  })

  it('源失败只让 quote unavailable，不拖垮 K 线；无效请求具名 unavailable', async () => {
    const store = storeAt()
    store.appendClosed([bar(aligned5, 100)], NOW)
    const withBadQuote = await queryWith(store, {
      state: 'unavailable', sourceId: MARKET_KLINE_SOURCE_ID, failureCode: 'provider-unavailable'
    }).query({ symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5, toMs: aligned5 + I5 })
    expect(withBadQuote.state).toBe('available')
    expect(withBadQuote.bars).toHaveLength(1)
    expect(withBadQuote.quote).toMatchObject({ state: 'unavailable', failureCode: 'provider-unavailable' })

    const bad = await queryWith(store).query({ symbol: 'SOLUSDT', interval: '5m', fromMs: 0, toMs: NOW })
    expect(bad).toMatchObject({ state: 'unavailable', failureCode: 'invalid-request' })
    const badInterval = await queryWith(store).query({ symbol: 'BTCUSDT', interval: '2m', fromMs: 0, toMs: NOW })
    expect(badInterval).toMatchObject({ state: 'unavailable', failureCode: 'invalid-request' })
    store.close()
  })

  it('六档保留期常量与输出 retentionDays 一致', async () => {
    const store = storeAt()
    const expected: Record<string, number | null> = {
      '1m': 30, '5m': 120, '15m': 180, '1h': 730, '4h': 1825, '1d': null
    }
    for (const [interval, retentionDays] of Object.entries(expected)) {
      const result = await queryWith(store).query({
        symbol: 'BTCUSDT', interval: interval as never, fromMs: NOW - I5, toMs: NOW
      })
      expect(result.retentionDays).toBe(retentionDays)
      expect(result.state).toBe('empty')
    }
    store.close()
  })

  it('forming 只在 forming 字段出现、不进 bars；未收盘那根不参与断档与已收盘统计', async () => {
    const store = storeAt()
    store.appendClosed([bar(aligned5 - I5, 99), bar(aligned5, 100)], NOW)
    const forming = {
      openMs: aligned5 + I5,
      closeMs: aligned5 + 2 * I5,
      open: 100, high: 101, low: 99, close: 100.5, volume: 42,
      sourceId: MARKET_KLINE_SOURCE_ID,
      observedAtMs: NOW
    }
    const result = await queryWith(store, quoteOk, {
      formingReader: async () => forming
    }).query({ symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5 - 2 * I5, toMs: NOW })
    expect(result.state).toBe('available')
    expect(result.forming).toEqual(forming)
    expect(result.bars.map(item => item.openMs)).not.toContain(forming.openMs)
    expect(result.bars.map(item => item.openMs)).toEqual([aligned5 - I5, aligned5])
    expect(result.coverage.presentBars).toBe(2)
    expect(result.gaps).toEqual([])
    expect(result.lastClosed?.openMs).toBe(aligned5)
    store.close()
  })

  it('forming 取不到/抛错/已收盘时省略，不影响 bars 与 quote；源关闭时也不外呼', async () => {
    const store = storeAt()
    store.appendClosed([bar(aligned5, 100)], NOW)
    const closedForming = {
      openMs: aligned5 - I5, closeMs: aligned5,
      open: 1, high: 1, low: 1, close: 1, volume: 1,
      sourceId: MARKET_KLINE_SOURCE_ID, observedAtMs: NOW
    }
    for (const formingReader of [
      async () => undefined,
      async () => { throw new Error('forming-unavailable') },
      async () => closedForming
    ]) {
      const result = await queryWith(store, quoteOk, { formingReader }).query({
        symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5 - I5, toMs: NOW
      })
      expect(result.state).toBe('available')
      expect(result.forming).toBeUndefined()
      expect(result.bars).toHaveLength(1)
      expect(result.quote).toMatchObject({ state: 'available' })
    }
    store.close()
  })

  it('quote+forming 共用 8 秒短缓存：窗口内重复 query 不重复外呼，过了再取', async () => {
    const store = storeAt()
    store.appendClosed([bar(aligned5, 100)], NOW)
    let clock = NOW
    let quoteCalls = 0
    let formingCalls = 0
    const service = createMarketKlineQueryService({
      store,
      now: () => clock,
      quoteReader: async () => { quoteCalls += 1; return quoteOk },
      formingReader: async () => {
        formingCalls += 1
        return {
          openMs: aligned5 + I5, closeMs: aligned5 + 2 * I5,
          open: 100, high: 101, low: 99, close: 100.5, volume: 42,
          sourceId: MARKET_KLINE_SOURCE_ID, observedAtMs: clock
        }
      }
    })
    const payload = { symbol: 'BTCUSDT', interval: '5m', fromMs: aligned5 - I5, toMs: NOW + 30_000 }
    await service.query(payload)
    await service.query(payload)
    expect(quoteCalls).toBe(1)
    expect(formingCalls).toBe(1)
    clock = NOW + 9_000
    await service.query(payload)
    expect(quoteCalls).toBe(2)
    expect(formingCalls).toBe(2)
    store.close()
  })
})
