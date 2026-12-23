import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import type { UsEquityPriceBasis } from '@capabilities/shared-contracts'
import {
  createPriceCandlesAccess,
  createUsEquityPriceLeg
} from '@capabilities/market-watch'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'

const dirs: string[] = []
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

/** 2026-12-22 周二（EST，UTC-5）：20:00Z = 15:00 ET 常规盘中。 */
const REGULAR_NOW = Date.parse('2026-12-22T20:10:00Z')
const AT_REGULAR = '2026-12-22T20:00:30.000Z'

const basisOf = (overrides: Partial<UsEquityPriceBasis> = {}): UsEquityPriceBasis => ({
  market: 'us-equity',
  instrument: 'AAPL',
  sourceId: 'twelve-data-market',
  venue: 'nasdaq',
  symbol: 'AAPL',
  quoteCurrency: 'USD',
  ...overrides
})

type FetchSeam = (url: string) => Promise<Readonly<{ status: number; body: unknown }>>

function barsBody(entries: ReadonlyArray<{ datetime: string; close: string; volume?: string }>): unknown {
  return {
    status: 'ok',
    meta: { symbol: 'AAPL', interval: '5min' },
    values: entries.map(entry => ({
      datetime: entry.datetime,
      open: entry.close, high: entry.close, low: entry.close, close: entry.close,
      volume: entry.volume ?? '100'
    }))
  }
}

function legWith(input: {
  nowMs?: number
  respond?: FetchSeam
  enabled?: boolean
  apiKey?: string
  readClosures?: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mw-price-'))
  dirs.push(dir)
  let calls: string[] = []
  const fetch: FetchSeam = async (url) => {
    calls.push(url)
    if (input.respond !== undefined) return input.respond(url)
    return { status: 200, body: barsBody([]) }
  }
  const access = createPriceCandlesAccess({
    dataDir: dir,
    now: () => input.nowMs ?? REGULAR_NOW,
    profileStore: {
      resolveProfile: async () => ({
        sourceId: 'twelve-data-market',
        enabled: input.enabled ?? true,
        credentialRef: 'twelve-data-market'
      })
    } as never,
    credentialStore: {
      getByRef: async () => (input.apiKey === undefined ? { apiKey: 'k' } : { apiKey: input.apiKey })
    } as never,
    fetch,
    ...(input.readClosures === undefined ? {} : { readTradingDayClosures: input.readClosures })
  })
  return { leg: createUsEquityPriceLeg(access), calls: () => calls }
}

const REGULAR_BARS = barsBody([
  { datetime: '2026-12-22 19:50:00', close: '100' },
  { datetime: '2026-12-22 19:55:00', close: '102' },
  // 20:00 开、20:05 收的 bar 在 at=20:00:30 之后才收：不许拿来当 at 的价
  { datetime: '2026-12-22 20:00:00', close: '109' }
])

describe('readUsEquityPriceAt：5m 收盘 bar、不看未来、容差 5m', () => {
  it('常规盘中取 close ≤ at 的最近已收盘 bar，未来 bar 不参与', async () => {
    const { leg, calls } = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    const reading = await leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR })
    expect(reading).toMatchObject({
      ok: true,
      price: 102,
      observedAt: '2026-12-22T20:00:00.000Z',
      resolution: '5m',
      session: 'regular',
      sourceId: 'twelve-data-market',
      symbol: 'AAPL',
      priceBasis: basisOf()
    })
    expect(calls().every(url => url.includes('/time_series'))).toBe(true)
    expect(calls().some(url => url.includes('/quote'))).toBe(false)
  })

  it('bar 超过容差默认 5m → bar-too-old；显式放宽容差才可读', async () => {
    const olderBars = barsBody([
      { datetime: '2026-12-22 19:50:00', close: '100' },
      { datetime: '2026-12-22 19:55:00', close: '102' }
    ])
    const { leg } = legWith({ respond: async () => ({ status: 200, body: olderBars }) })
    const tooOld = await leg.readAt({ priceBasis: basisOf(), at: '2026-12-22T20:06:00.000Z' })
    expect(tooOld).toMatchObject({ ok: false, reason: 'bar-too-old' })
    const loosened = await leg.readAt({
      priceBasis: basisOf(), at: '2026-12-22T20:06:00.000Z', toleranceMs: 6 * 60_000
    })
    expect(loosened).toMatchObject({ ok: true, price: 102, observedAt: '2026-12-22T20:00:00.000Z' })
  })

  it('源返回成功但没有可用 bar → no-bar-at-or-before；超出 7 天 → before-retention', async () => {
    const empty = await legWith({ respond: async () => ({ status: 200, body: barsBody([]) }) })
      .leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR })
    expect(empty).toMatchObject({ ok: false, reason: 'no-bar-at-or-before' })

    const old = await legWith({ nowMs: REGULAR_NOW }).leg.readAt({
      priceBasis: basisOf(), at: '2026-12-10T15:00:00.000Z'
    })
    expect(old).toMatchObject({ ok: false, reason: 'before-retention' })
  })

  it('池外、交易所不符、源不符都在发请求前拒', async () => {
    const { leg, calls } = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await leg.readAt({ priceBasis: basisOf({ symbol: 'IBM' as never, instrument: 'IBM' as never }), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'symbol-not-in-pool' })
    expect(await leg.readAt({ priceBasis: basisOf({ venue: 'nyse-arca' }), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    expect(await leg.readAt({ priceBasis: basisOf({ sourceId: 'other-source' as never }), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'instrument-unsupported' })
    expect(calls()).toHaveLength(0)
  })
})

describe('readUsEquityPriceAt：时段门与失败码', () => {
  it('盘前与盘后 5m 未覆盖 → session-unsupported，且不外呼', async () => {
    const pre = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await pre.leg.readAt({ priceBasis: basisOf(), at: '2026-12-22T14:00:00.000Z' }))
      .toMatchObject({ ok: false, reason: 'session-unsupported' })
    expect(pre.calls()).toHaveLength(0)

    const after = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await after.leg.readAt({ priceBasis: basisOf(), at: '2026-12-22T22:00:00.000Z' }))
      .toMatchObject({ ok: false, reason: 'session-unsupported' })
    expect(after.calls()).toHaveLength(0)
  })

  it('周末/过夜休市 → session-closed；日历读不到 → session-unknown', async () => {
    const weekend = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await weekend.leg.readAt({ priceBasis: basisOf(), at: '2026-12-19T17:00:00.000Z' }))
      .toMatchObject({ ok: false, reason: 'session-closed' })
    expect(weekend.calls()).toHaveLength(0)

    const overnight = legWith({ respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await overnight.leg.readAt({ priceBasis: basisOf(), at: '2026-12-23T02:00:00.000Z' }))
      .toMatchObject({ ok: false, reason: 'session-closed' })

    const unknown = legWith({
      respond: async () => ({ status: 200, body: REGULAR_BARS }),
      readClosures: () => { throw new Error('calendar-unreadable') }
    })
    expect(await unknown.leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'session-unknown' })
    expect(unknown.calls()).toHaveLength(0)
  })

  it('窗口门：15:30 ET + 60m 仍在同日盘后 → 可读；跨到 20:30 休市 → window-crosses-close', async () => {
    const body = barsBody([{ datetime: '2026-12-22 20:25:00', close: '105' }])
    const { leg } = legWith({
      nowMs: Date.parse('2026-12-22T20:40:00Z'),
      respond: async () => ({ status: 200, body })
    })
    const allowed = await leg.readAt({
      priceBasis: basisOf(), at: '2026-12-22T20:30:00.000Z', windowMs: 60 * 60_000
    })
    expect(allowed).toMatchObject({ ok: true, price: 105, session: 'regular' })
    const crossing = await leg.readAt({
      priceBasis: basisOf(), at: '2026-12-22T20:30:00.000Z', windowMs: 5 * 60 * 60_000
    })
    expect(crossing).toMatchObject({ ok: false, reason: 'window-crosses-close' })
  })

  it('源关/凭据/超频/不可达各自具名，不折成没有数据', async () => {
    const disabled = legWith({ enabled: false, respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await disabled.leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'source-disabled' })
    expect(disabled.calls()).toHaveLength(0)

    const noKey = legWith({ apiKey: '', respond: async () => ({ status: 200, body: REGULAR_BARS }) })
    expect(await noKey.leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'credential-invalid' })
    expect(noKey.calls()).toHaveLength(0)

    const limited = legWith({ respond: async () => ({ status: 429, body: { status: 'error', code: 429 } }) })
    expect(await limited.leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'provider-rate-limited' })

    const down = legWith({ respond: async () => ({ status: 500, body: {} }) })
    expect(await down.leg.readAt({ priceBasis: basisOf(), at: AT_REGULAR }))
      .toMatchObject({ ok: false, reason: 'provider-unavailable' })
  })
})

describe('readUsEquityLivePrice：quote 只做现价，不拿昨收或 5m bar 顶', () => {
  const quoteNow = Date.parse('2026-12-23T16:31:40Z') // 11:31:40 ET 常规盘中
  const quoteBody = (asOfMs: number, symbol = 'AAPL') => ({
    symbol,
    currency: 'USD',
    datetime: '2026-12-23',
    timestamp: Math.floor(asOfMs / 1000),
    last_quote_at: Math.floor(asOfMs / 1000),
    open: '340', high: '342', low: '339', close: '341.28', previous_close: '340.1', volume: '1000'
  })

  it('当前时段内的 quote → ok delayed，observedAt 取源时刻，不读 5m bar', async () => {
    let urls: string[] = []
    const asOf = quoteNow - 40_000
    const { leg } = legWith({
      nowMs: quoteNow,
      respond: async (url) => { urls.push(url); return { status: 200, body: quoteBody(asOf) } }
    })
    const reading = await leg.readLive({ priceBasis: basisOf() })
    expect(reading).toMatchObject({
      ok: true,
      price: 341.28,
      observedAt: new Date(asOf).toISOString(),
      resolution: 'quote',
      dataState: 'delayed',
      session: 'regular',
      sourceId: 'twelve-data-market',
      symbol: 'AAPL'
    })
    expect(urls.every(url => url.includes('/quote'))).toBe(true)
  })

  it('源时刻属于上一交易日 → quote-pre-session；本时段内过期 → quote-stale', async () => {
    const previous = Date.parse('2026-12-22T20:59:00Z') // 前一日收盘 15:59 ET
    const prior = await legWith({
      nowMs: quoteNow,
      respond: async () => ({ status: 200, body: quoteBody(previous) })
    }).leg.readLive({ priceBasis: basisOf() })
    expect(prior).toMatchObject({ ok: false, reason: 'quote-pre-session' })

    const stale = await legWith({
      nowMs: quoteNow,
      respond: async () => ({ status: 200, body: quoteBody(quoteNow - 10 * 60_000) })
    }).leg.readLive({ priceBasis: basisOf() })
    expect(stale).toMatchObject({ ok: false, reason: 'quote-stale' })
  })

  it('休市不读 quote → session-closed；源没报价 → no-quote-at-source', async () => {
    const closed = legWith({
      nowMs: Date.parse('2026-12-19T17:00:00Z'),
      respond: async () => ({ status: 200, body: quoteBody(quoteNow) })
    })
    expect(await closed.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'session-closed' })
    expect(closed.calls()).toHaveLength(0)

    const empty = legWith({
      nowMs: quoteNow,
      respond: async () => ({ status: 200, body: { symbol: 'AAPL', status: 'ok' } })
    })
    expect(await empty.leg.readLive({ priceBasis: basisOf() }))
      .toMatchObject({ ok: false, reason: 'no-quote-at-source' })
  })
})
