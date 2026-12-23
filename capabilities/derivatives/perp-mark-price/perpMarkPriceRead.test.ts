import { describe, expect, it, vi } from 'vitest'

import { PERP_MARK_PRICE_BASES } from '../contracts/perpMarkPrice'
import type { BinanceMarkPriceClient, MarkPriceBar } from './binanceMarkPriceClient'
import { createPerpMarkPriceReadPort, notWiredPerpMarkPriceReader } from './perpMarkPriceRead'

const BASE = Date.parse('2026-12-24T10:00:00.000Z')
const BTC = PERP_MARK_PRICE_BASES.btc
const bars: readonly MarkPriceBar[] = [
  { openMs: BASE - 300_000, closeMs: BASE, close: 46990 },
  { openMs: BASE, closeMs: BASE + 300_000, close: 47000.5 },
  { openMs: BASE + 300_000, closeMs: BASE + 600_000, close: 47100 }
]

type PremiumResult = Awaited<ReturnType<BinanceMarkPriceClient['requestPremiumIndex']>>
type KlinesResult = Awaited<ReturnType<BinanceMarkPriceClient['requestMarkPriceKlines']>>

function fakeClient(overrides: Partial<{
  premium: () => Promise<PremiumResult>
  klines: () => Promise<KlinesResult>
}> = {}) {
  const requestPremiumIndex = vi.fn(async (_input: Readonly<{ symbol: string }>): Promise<PremiumResult> =>
    overrides.premium?.() ?? { ok: true as const, markPrice: 47000.5, observedAtMs: BASE - 1_000 })
  const requestMarkPriceKlines = vi.fn(async (_input: Readonly<{
    symbol: string
    startTime: number
    endTime: number
    limit: number
  }>): Promise<KlinesResult> => overrides.klines?.() ?? { ok: true as const, bars })
  return {
    client: { requestPremiumIndex, requestMarkPriceKlines } as unknown as BinanceMarkPriceClient,
    requestPremiumIndex,
    requestMarkPriceKlines
  }
}

describe('币永续标记价读口：同源、不看未来、容差与缓存', () => {
  it('现价用 premiumIndex.markPrice 与源 time，不用 K 线、不调 markPriceKlines', async () => {
    const fake = fakeClient()
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => BASE })
    await expect(reader.readPerpMarkPrice({ priceBasis: BTC })).resolves.toEqual({
      ok: true,
      price: 47000.5,
      observedAt: new Date(BASE - 1_000).toISOString(),
      resolution: 'mark',
      dataState: 'live',
      session: 'continuous',
      sourceId: 'binance-futures-positioning',
      symbol: 'BTCUSDT',
      priceBasis: BTC
    })
    expect(fake.requestPremiumIndex).toHaveBeenCalledTimes(1)
    expect(fake.requestMarkPriceKlines).not.toHaveBeenCalled()
  })

  it('现价短缓存 5 秒；过期后重取；源时间超过 60 秒 → quote-stale', async () => {
    let now = BASE
    const fake = fakeClient()
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => now })
    await reader.readPerpMarkPrice({ priceBasis: BTC })
    await reader.readPerpMarkPrice({ priceBasis: BTC })
    expect(fake.requestPremiumIndex).toHaveBeenCalledTimes(1)
    now = BASE + 5_001
    await reader.readPerpMarkPrice({ priceBasis: BTC })
    expect(fake.requestPremiumIndex).toHaveBeenCalledTimes(2)

    const stale = createPerpMarkPriceReadPort({
      client: fakeClient({ premium: async () => ({ ok: true, markPrice: 47000, observedAtMs: BASE - 61_000 }) }).client,
      now: () => BASE
    })
    await expect(stale.readPerpMarkPrice({ priceBasis: BTC })).resolves.toEqual({ ok: false, reason: 'quote-stale' })
  })

  it('时点价取 close ≤ at 的最近已收盘 5m bar，不看未来 bar', async () => {
    const fake = fakeClient()
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => BASE })
    const at = new Date(BASE + 7 * 60_000 + 30_000).toISOString() // 10:07:30，10:05–10:10 那根还没收
    await expect(reader.readPerpMarkPriceAt({ priceBasis: BTC, at })).resolves.toEqual({
      ok: true,
      price: 47000.5,
      observedAt: new Date(BASE + 300_000).toISOString(),
      resolution: '5m',
      session: 'continuous',
      sourceId: 'binance-futures-positioning',
      symbol: 'BTCUSDT',
      priceBasis: BTC
    })
    expect(fake.requestMarkPriceKlines).toHaveBeenCalledTimes(1)
    const call = fake.requestMarkPriceKlines.mock.calls[0]![0] as Readonly<{ symbol: string; endTime: number }>
    expect(call.symbol).toBe('BTCUSDT')
    expect(call.endTime).toBe(BASE + 7 * 60_000 + 30_000)
  })

  it('容差 5 分钟：超过即 bar-too-old；前面没有已收盘 bar → no-bar-at-or-before', async () => {
    const fake = fakeClient()
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => BASE })
    await expect(reader.readPerpMarkPriceAt({
      priceBasis: BTC, at: new Date(BASE + 16 * 60_000).toISOString()
    })).resolves.toEqual({ ok: false, reason: 'bar-too-old' })
    await expect(reader.readPerpMarkPriceAt({
      priceBasis: BTC, at: new Date(BASE - 10 * 60_000).toISOString()
    })).resolves.toEqual({ ok: false, reason: 'no-bar-at-or-before' })
  })

  it('同一时点查询命中短缓存，不再外呼', async () => {
    let now = BASE
    const fake = fakeClient()
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => now })
    const at = new Date(BASE + 300_000).toISOString()
    await reader.readPerpMarkPriceAt({ priceBasis: BTC, at })
    await reader.readPerpMarkPriceAt({ priceBasis: BTC, at })
    expect(fake.requestMarkPriceKlines).toHaveBeenCalledTimes(1)
    now = BASE + 60_001
    await reader.readPerpMarkPriceAt({ priceBasis: BTC, at })
    expect(fake.requestMarkPriceKlines).toHaveBeenCalledTimes(2)
  })

  it('早于 8 天保留窗的 at 回 before-retention，不请求 K 线、也不拿旧 bar 成功', async () => {
    const oldMs = BASE - 8 * 24 * 60 * 60_000 - 1
    const fake = fakeClient({
      klines: async () => ({
        ok: true as const,
        bars: [{ openMs: oldMs - 300_000, closeMs: oldMs, close: 30000 }]
      })
    })
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => BASE })
    await expect(reader.readPerpMarkPriceAt({ priceBasis: BTC, at: new Date(oldMs).toISOString() }))
      .resolves.toEqual({ ok: false, reason: 'before-retention' })
    expect(fake.requestMarkPriceKlines).toHaveBeenCalledTimes(0)
  })

  it('源开关：关闭 → source-disabled；未接线 → not-wired；不对外呼', async () => {
    const fake = fakeClient()
    const disabled = createPerpMarkPriceReadPort({
      client: fake.client, sourceState: async () => 'disabled'
    })
    await expect(disabled.readPerpMarkPrice({ priceBasis: BTC })).resolves.toEqual({ ok: false, reason: 'source-disabled' })
    const unwired = createPerpMarkPriceReadPort({
      client: fake.client, sourceState: async () => 'unwired'
    })
    await expect(unwired.readPerpMarkPriceAt({ priceBasis: BTC, at: new Date(BASE).toISOString() }))
      .resolves.toEqual({ ok: false, reason: 'not-wired' })
    expect(fake.requestPremiumIndex).not.toHaveBeenCalled()
    expect(fake.requestMarkPriceKlines).not.toHaveBeenCalled()
    await expect(notWiredPerpMarkPriceReader.readPerpMarkPrice({ priceBasis: BTC }))
      .resolves.toEqual({ ok: false, reason: 'not-wired' })
  })

  it('限流失败原样带回 retryAt；不支持的 basis 具名失败', async () => {
    const fake = fakeClient({
      premium: async () => ({ ok: false, reason: 'provider-rate-limited', retryAt: new Date(BASE + 30_000).toISOString() })
    })
    const reader = createPerpMarkPriceReadPort({ client: fake.client, now: () => BASE })
    await expect(reader.readPerpMarkPrice({ priceBasis: BTC })).resolves.toEqual({
      ok: false, reason: 'provider-rate-limited', retryAt: new Date(BASE + 30_000).toISOString()
    })
    await expect(reader.readPerpMarkPrice({
      priceBasis: { ...BTC, symbol: 'ETHUSDT' }
    })).resolves.toEqual({ ok: false, reason: 'symbol-not-in-pool' })
    await expect(reader.readPerpMarkPrice({
      priceBasis: { ...BTC, market: 'crypto-spot' } as never
    })).resolves.toEqual({ ok: false, reason: 'instrument-unsupported' })
  })
})
