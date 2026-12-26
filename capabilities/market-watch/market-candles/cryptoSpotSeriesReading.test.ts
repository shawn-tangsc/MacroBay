import { describe, expect, it } from 'vitest'

import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import { createCryptoSpotSeriesReader } from '@capabilities/market-watch'

const HOUR = 3_600_000
const NOW = Date.parse('2026-12-26T01:00:00.000Z')

const basis: CryptoSpotPriceBasis = {
  market: 'crypto-spot', instrument: 'btc', sourceId: 'binance-spot-market',
  venue: 'binance-spot', symbol: 'BTCUSDT', quoteCurrency: 'USDT'
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

const kline = (openMs: number, close: number, overrides: { high?: number; low?: number; volume?: number } = {}): unknown[] => [
  openMs, close, overrides.high ?? close + 1, overrides.low ?? close - 1, close,
  overrides.volume ?? 12, openMs + HOUR - 1, '0', 1, '0', '0', '0'
]

function readerWith(input: {
  now?: () => number
  enabled?: boolean
  respond?: (url: string) => Promise<Response>
} = {}) {
  const urls: string[] = []
  const reader = createCryptoSpotSeriesReader({
    profileStore: { resolveProfile: async () => ({ enabled: input.enabled ?? true }) },
    now: input.now ?? (() => NOW),
    fetch: (async (url: string) => {
      urls.push(url)
      if (input.respond !== undefined) return input.respond(url)
      return json([])
    }) as never
  })
  return { reader, urls }
}

describe('币现货 K 线序列腿：只读 Binance 现货，不读 fapi', () => {
  it('取区间内小时线：解析 OHLCV 并按开盘时刻对齐、收线 = 开盘 + 区间', async () => {
    const openMs = Date.parse('2026-12-25T23:00:00.000Z')
    const { reader, urls } = readerWith({
      respond: async () => json([kline(openMs, 100), kline(openMs + HOUR, 101)])
    })
    const result = await reader.readSeries({
      basis, interval: '1h', fromMs: Date.parse('2026-12-25T22:00:00.000Z'), toMs: NOW
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.bars).toEqual([
      { openMs, closeMs: openMs + HOUR, open: 100, high: 101, low: 99, close: 100, volume: 12, sourceId: 'binance-spot-market' },
      { openMs: openMs + HOUR, closeMs: openMs + 2 * HOUR, open: 101, high: 102, low: 100, close: 101, volume: 12, sourceId: 'binance-spot-market' }
    ])
    expect(urls).toHaveLength(1)
    expect(urls[0]).toMatch(/^https:\/\/api\.binance\.com\/api\/v3\/klines\?/u)
    expect(urls[0]).toContain('interval=1h')
    expect(urls[0]).toContain('symbol=BTCUSDT')
    expect(urls.join(' ')).not.toContain('fapi')
    expect(urls.join(' ')).not.toContain('futures')
  })

  it('坏行丢弃（不对齐 / 高低倒挂 / 非正价 / 负量），空数组是「源正常但没数」', async () => {
    const openMs = Date.parse('2026-12-25T23:00:00.000Z')
    const mixed = [
      kline(openMs, 100),
      kline(openMs + 1, 100), // 不对齐 → 丢
      kline(openMs + HOUR, 100, { high: 90, low: 110 }), // 高低倒挂 → 丢
      kline(openMs + 2 * HOUR, 100, { low: 200 }), // close < low → 丢
      kline(openMs + 3 * HOUR, 100, { volume: -1 }) // 负量 → 丢
    ]
    const { reader } = readerWith({ respond: async () => json(mixed) })
    const result = await reader.readSeries({
      basis, interval: '1h', fromMs: openMs, toMs: openMs + 4 * HOUR
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.bars).toHaveLength(1)
    expect(result.bars[0]?.openMs).toBe(openMs)

    const empty = readerWith({ respond: async () => json([]) })
    await expect(empty.reader.readSeries({ basis, interval: '5m', fromMs: openMs, toMs: openMs + 86_400_000 }))
      .resolves.toEqual({ ok: true, bars: [] })
  })

  it('永续基不冒充现货：不发请求、直接拒 instrument-unsupported', async () => {
    const perp = { ...basis, market: 'crypto-perp' } as never
    const { reader, urls } = readerWith({ respond: async () => json([kline(Date.parse('2026-12-25T23:00:00Z'), 100)]) })
    await expect(reader.readSeries({ basis: perp, interval: '1h', fromMs: 0, toMs: HOUR }))
      .resolves.toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    expect(urls).toHaveLength(0)
  })

  it('源关着不发请求 → source-disabled；超频/坏响应/400 各有具名原因', async () => {
    const disabled = readerWith({ enabled: false, respond: async () => json([]) })
    await expect(disabled.reader.readSeries({ basis, interval: '1h', fromMs: 0, toMs: HOUR }))
      .resolves.toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(disabled.urls).toHaveLength(0)

    const limited = readerWith({ respond: async () => json({ code: -1003 }, 429, { 'retry-after': '7' }) })
    const rate = await limited.reader.readSeries({ basis, interval: '1h', fromMs: 0, toMs: HOUR })
    expect(rate).toMatchObject({ ok: false, reason: 'provider-rate-limited' })
    expect(rate.ok === false ? rate.retryAt : undefined).toBe(new Date(NOW + 7000).toISOString())

    const badSymbol = readerWith({ respond: async () => json({ code: -1121 }, 400) })
    await expect(badSymbol.reader.readSeries({ basis, interval: '1h', fromMs: 0, toMs: HOUR }))
      .resolves.toMatchObject({ ok: false, reason: 'instrument-unsupported' })

    const broken = readerWith({ respond: async () => new Response('not-json', { status: 200 }) })
    await expect(broken.reader.readSeries({ basis, interval: '1h', fromMs: 0, toMs: HOUR }))
      .resolves.toMatchObject({ ok: false, reason: 'provider-unavailable' })
  })

  it('同一区间短缓存内不重打；区间宽过单次上限给具名原因', async () => {
    const openMs = Date.parse('2026-12-25T23:00:00.000Z')
    const { reader, urls } = readerWith({ respond: async () => json([kline(openMs, 100)]) })
    const input = { basis, interval: '1h' as const, fromMs: openMs, toMs: openMs + HOUR }
    await reader.readSeries(input)
    await reader.readSeries(input)
    expect(urls).toHaveLength(1)
    await reader.readSeries({ ...input, toMs: openMs + 2 * HOUR })
    expect(urls).toHaveLength(2)

    const wide = await reader.readSeries({ basis, interval: '1h', fromMs: 0, toMs: 60 * 86_400_000 })
    expect(wide).toMatchObject({ ok: false, reason: 'series-window-too-wide' })
  })
})
