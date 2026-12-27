import { describe, expect, it } from 'vitest'

import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'
import { createCryptoSpotPriceLeg } from '@capabilities/market-watch'

const AT = '2026-12-23T12:00:30.000Z'
const NOW = Date.parse('2026-12-23T12:10:00Z')
const FIVE_MINUTES = 5 * 60_000

const basisOf = (overrides: Partial<CryptoSpotPriceBasis> = {}): CryptoSpotPriceBasis => ({
  market: 'crypto-spot',
  instrument: 'btc',
  sourceId: 'binance-spot-market',
  venue: 'binance-spot',
  symbol: 'BTCUSDT',
  quoteCurrency: 'USDT',
  ...overrides
})

const kline = (openMs: number, close: string): unknown[] => [
  openMs, close, close, close, close, '10', openMs + FIVE_MINUTES - 1,
  '100', 10, '5', '50', '0'
]

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } })

function legWith(input: {
  now?: () => number
  respond?: (url: string) => Promise<Response>
  enabled?: boolean
} = {}) {
  const urls: string[] = []
  const fetchImpl: typeof fetch = async (url, init) => {
    void init
    urls.push(String(url))
    if (input.respond !== undefined) return input.respond(String(url))
    return jsonResponse([])
  }
  const leg = createCryptoSpotPriceLeg({
    profileStore: {
      resolveProfile: async () => ({ enabled: input.enabled ?? true })
    } as never,
    now: input.now ?? (() => NOW),
    fetch: fetchImpl
  })
  return { leg, urls }
}

const BARS = [
  kline(Date.parse('2026-12-23T11:50:00Z'), '95'),
  kline(Date.parse('2026-12-23T11:55:00Z'), '100'),
  // 12:00 开、12:05 收：在 at=12:00:30 之后才收，不许拿
  kline(Date.parse('2026-12-23T12:00:00Z'), '101')
]

describe('readCryptoSpotPriceAt：Binance 现货 5m，不用 fapi 合约 K 线', () => {
  it('取 close ≤ at 的最近已收盘 5m 现货 bar，未来 bar 不参与', async () => {
    const { leg, urls } = legWith({ respond: async () => jsonResponse(BARS) })
    const reading = await leg.readAt({ priceBasis: basisOf(), at: AT })
    expect(reading).toMatchObject({
      ok: true,
      price: 100,
      observedAt: '2026-12-23T12:00:00.000Z',
      resolution: '5m',
      session: 'continuous',
      sourceId: 'binance-spot-market',
      symbol: 'BTCUSDT',
      priceBasis: basisOf()
    })
    expect(urls.length).toBeGreaterThan(0)
    expect(urls.every(url => url.startsWith('https://api.binance.com/api/v3/klines'))).toBe(true)
    expect(urls.some(url => url.includes('fapi') || url.includes('futures'))).toBe(false)
  })

  it('容差 5m：超过 → bar-too-old，显式放宽才可读', async () => {
    const olderBars = [
      kline(Date.parse('2026-12-23T11:50:00Z'), '95'),
      kline(Date.parse('2026-12-23T11:55:00Z'), '100')
    ]
    const { leg } = legWith({ respond: async () => jsonResponse(olderBars) })
    const tooOld = await leg.readAt({ priceBasis: basisOf(), at: '2026-12-23T12:06:00.000Z' })
    expect(tooOld).toMatchObject({ ok: false, reason: 'bar-too-old' })
    const loosened = await leg.readAt({
      priceBasis: basisOf(), at: '2026-12-23T12:06:00.000Z', toleranceMs: 6 * 60_000
    })
    expect(loosened).toMatchObject({ ok: true, price: 100 })
  })

  it('没到收盘的当前 bar 不许当已收盘', async () => {
    const nowMs = Date.parse('2026-12-23T12:02:00Z') // 12:00 bar 要在 12:05 才收
    const { leg } = legWith({ now: () => nowMs, respond: async () => jsonResponse(BARS) })
    const reading = await leg.readAt({
      priceBasis: basisOf(), at: '2026-12-23T12:10:00.000Z', toleranceMs: 20 * 60_000
    })
    expect(reading).toMatchObject({ ok: true, price: 100 })
  })

  it('源成功但无 bar → no-bar-at-or-before；池外/品种不符/源不符先拒', async () => {
    const empty = await legWith({ respond: async () => jsonResponse([]) })
      .leg.readAt({ priceBasis: basisOf(), at: AT })
    expect(empty).toMatchObject({ ok: false, reason: 'no-bar-at-or-before' })

    const bad = legWith({ respond: async () => jsonResponse(BARS) })
    expect(await bad.leg.readAt({ priceBasis: basisOf({ symbol: 'ETHUSDT' }), at: AT }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    expect(await bad.leg.readAt({ priceBasis: basisOf({ instrument: 'sol', symbol: 'BTCUSDT' }), at: AT }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    const sol = await legWith({ respond: async () => jsonResponse(BARS) })
      .leg.readAt({ priceBasis: basisOf({ instrument: 'sol', symbol: 'SOLUSDT' }), at: AT })
    expect(sol).toMatchObject({
      ok: true, symbol: 'SOLUSDT', priceBasis: { instrument: 'sol', symbol: 'SOLUSDT' }
    })
    expect(await bad.leg.readAt({ priceBasis: basisOf({ sourceId: 'binance-futures-positioning' as never }), at: AT }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    expect(await bad.leg.readAt({ priceBasis: basisOf(), at: 'not-a-time' }))
      .toMatchObject({ ok: false, reason: 'no-bar-at-or-before' })
    expect(bad.urls).toHaveLength(0)
  })

  it('源关不掉用缓存/不发请求；超频、不可达、坏响应各有原因码', async () => {
    const disabled = legWith({ enabled: false, respond: async () => jsonResponse(BARS) })
    expect(await disabled.leg.readAt({ priceBasis: basisOf(), at: AT }))
      .toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(disabled.urls).toHaveLength(0)

    const limited = legWith({ respond: async () => jsonResponse({ code: -1003 }, 429, { 'retry-after': '5' }) })
    expect(await limited.leg.readAt({ priceBasis: basisOf(), at: AT }))
      .toMatchObject({ ok: false, reason: 'provider-rate-limited' })

    const down = legWith({ respond: async () => jsonResponse({ msg: 'down' }, 500) })
    expect(await down.leg.readAt({ priceBasis: basisOf(), at: AT }))
      .toMatchObject({ ok: false, reason: 'provider-unavailable' })

    const broken = legWith({ respond: async () => new Response('not-json', { status: 200 }) })
    expect(await broken.leg.readAt({ priceBasis: basisOf(), at: AT }))
      .toMatchObject({ ok: false, reason: 'provider-unavailable' })
  })
})

describe('readCryptoSpotLivePrice：Binance 现货最新价，5 秒缓存、源时刻过期即 quote-stale', () => {
  const liveNow = Date.parse('2026-12-23T12:00:30Z')
  const ticker = (closeTimeMs: number) => ({
    symbol: 'BTCUSDT', lastPrice: '50123.45', closeTime: closeTimeMs
  })

  it('取最新成交价与源时刻；5 秒内重复读不打请求，过 5 秒再取', async () => {
    let clock = liveNow
    let calls = 0
    const { leg } = legWith({
      now: () => clock,
      respond: async (url) => {
        calls += 1
        expect(url).toContain('/api/v3/ticker/24hr')
        expect(url).toContain('symbol=BTCUSDT')
        return jsonResponse(ticker(clock - 1000))
      }
    })
    const first = await leg.readLive({ priceBasis: basisOf() })
    expect(first).toMatchObject({
      ok: true,
      price: 50123.45,
      observedAt: new Date(liveNow - 1000).toISOString(),
      resolution: 'last',
      dataState: 'live',
      session: 'continuous',
      sourceId: 'binance-spot-market',
      symbol: 'BTCUSDT'
    })
    const second = await leg.readLive({ priceBasis: basisOf() })
    expect(second).toMatchObject({ ok: true, price: 50123.45 })
    expect(calls).toBe(1)
    clock = liveNow + 6_000
    await leg.readLive({ priceBasis: basisOf() })
    expect(calls).toBe(2)
  })

  it('无源时刻或源时刻太旧 → quote-stale，不拿旧价顶', async () => {
    const noTime = legWith({
      now: () => liveNow,
      respond: async () => jsonResponse({ symbol: 'BTCUSDT', lastPrice: '50123.45' })
    })
    expect(await noTime.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'quote-stale' })

    const old = legWith({
      now: () => liveNow,
      respond: async () => jsonResponse(ticker(liveNow - 61_000))
    })
    expect(await old.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'quote-stale' })
  })

  it('源关/品种不符/429 各有原因码，不伪装成现价', async () => {
    const disabled = legWith({ enabled: false, respond: async () => jsonResponse(ticker(liveNow)) })
    expect(await disabled.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(disabled.urls).toHaveLength(0)

    const bad = legWith({ now: () => liveNow, respond: async () => jsonResponse(ticker(liveNow)) })
    expect(await bad.leg.readLive({ priceBasis: basisOf({ symbol: 'ETHUSDT' }) }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })

    const limited = legWith({
      now: () => liveNow,
      respond: async () => jsonResponse({ code: -1003 }, 429, { 'retry-after': '5' })
    })
    expect(await limited.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'provider-rate-limited' })
  })
})
