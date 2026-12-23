import { describe, expect, it, vi } from 'vitest'

import { createBinanceMarkPriceClient } from './binanceMarkPriceClient'

const NOW = Date.parse('2026-12-24T10:00:00.000Z')
const jsonResponse = (body: unknown, init: Readonly<{ status?: number; retryAfter?: string }> = {}) => ({
  ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
  status: init.status ?? 200,
  redirected: false,
  headers: {
    get: (name: string) => name.toLowerCase() === 'content-type'
      ? 'application/json'
      : name.toLowerCase() === 'retry-after' ? (init.retryAfter ?? null) : null
  },
  text: async () => JSON.stringify(body)
}) as unknown as Response

describe('币永续标记价客户端：只走 premiumIndex.markPrice 与 markPriceKlines', () => {
  it('premiumIndex 解析 markPrice 与源 time，不拿 lastFundingRate 当价', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({
      symbol: 'BTCUSDT', markPrice: '47000.5', time: NOW, lastFundingRate: '0.0001'
    }))
    const client = createBinanceMarkPriceClient({ platformFetch: fetchMock as unknown as typeof fetch, now: () => NOW })
    await expect(client.requestPremiumIndex({ symbol: 'BTCUSDT' })).resolves.toEqual({
      ok: true, markPrice: 47000.5, observedAtMs: NOW
    })
    const url = String(fetchMock.mock.calls[0]?.[0])
    expect(url).toContain('/fapi/v1/premiumIndex?symbol=BTCUSDT')
  })

  it('premiumIndex 缺 markPrice → mark-price-unavailable；缺 time → quote-stale；空响应 → no-quote-at-source', async () => {
    const make = (body: unknown) => createBinanceMarkPriceClient({
      platformFetch: vi.fn(async () => jsonResponse(body)) as unknown as typeof fetch, now: () => NOW
    })
    await expect(make({ symbol: 'BTCUSDT', time: NOW }).requestPremiumIndex({ symbol: 'BTCUSDT' }))
      .resolves.toEqual({ ok: false, reason: 'mark-price-unavailable' })
    await expect(make({ symbol: 'BTCUSDT', markPrice: '47000' }).requestPremiumIndex({ symbol: 'BTCUSDT' }))
      .resolves.toEqual({ ok: false, reason: 'quote-stale' })
    await expect(make([]).requestPremiumIndex({ symbol: 'BTCUSDT' }))
      .resolves.toEqual({ ok: false, reason: 'no-quote-at-source' })
  })

  it('markPriceKlines 走标记价 K 线端点，closeMs = openMs + 5m；不是成交 K 线', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse([
      [NOW - 600_000, '0', '0', '0', '46990', '0', NOW - 300_000],
      [NOW - 300_000, '0', '0', '0', '47000.5', '0', NOW]
    ]))
    const client = createBinanceMarkPriceClient({ platformFetch: fetchMock as unknown as typeof fetch, now: () => NOW })
    await expect(client.requestMarkPriceKlines({
      symbol: 'BTCUSDT', startTime: NOW - 900_000, endTime: NOW, limit: 3
    })).resolves.toEqual({
      ok: true,
      bars: [
        { openMs: NOW - 600_000, closeMs: NOW - 300_000, close: 46990 },
        { openMs: NOW - 300_000, closeMs: NOW, close: 47000.5 }
      ]
    })
    const url = String(fetchMock.mock.calls[0]?.[0])
    expect(url).toContain('/fapi/v1/markPriceKlines?')
    expect(url).toContain('interval=5m')
    expect(url).not.toContain('/fapi/v1/klines')
  })

  it('限流（429/418）→ provider-rate-limited + retryAt；404 标记价 K 线 → mark-price-unavailable；网络失败 → provider-unavailable', async () => {
    const limited = createBinanceMarkPriceClient({
      platformFetch: vi.fn(async () => jsonResponse({}, { status: 429, retryAfter: '12' })) as unknown as typeof fetch,
      now: () => NOW
    })
    await expect(limited.requestPremiumIndex({ symbol: 'BTCUSDT' })).resolves.toEqual({
      ok: false, reason: 'provider-rate-limited', retryAt: new Date(NOW + 12_000).toISOString()
    })
    const missing = createBinanceMarkPriceClient({
      platformFetch: vi.fn(async () => jsonResponse({}, { status: 404 })) as unknown as typeof fetch,
      now: () => NOW
    })
    await expect(missing.requestMarkPriceKlines({ symbol: 'BTCUSDT', startTime: NOW - 900_000, endTime: NOW, limit: 3 }))
      .resolves.toEqual({ ok: false, reason: 'mark-price-unavailable' })
    const down = createBinanceMarkPriceClient({
      platformFetch: vi.fn(async () => { throw new Error('network') }) as unknown as typeof fetch,
      now: () => NOW
    })
    await expect(down.requestPremiumIndex({ symbol: 'BTCUSDT' })).resolves.toEqual({
      ok: false, reason: 'provider-unavailable'
    })
  })
})
