import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import {
  createMarketCandlesRateLimiter,
  createMarketCandlesStore,
  createTwelveDataQuoteClient,
  createUsEquityQuoteService,
  evaluateEquityQuoteFreshness,
  usEquitySessionAt,
  type UsEquitySessionReading
} from '@capabilities/market-watch'

const NOW = Date.parse('2026-12-22T15:00:00Z') // 10:00 ET 周二盘中
const REGULAR: UsEquitySessionReading = { session: 'regular', calendarBasis: 'rule' }
const CLOSED: UsEquitySessionReading = { session: 'closed', closureKind: 'overnight', calendarBasis: 'rule' }
const dirs: string[] = []

afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function storeAt() {
  const dir = mkdtempSync(join(tmpdir(), 'mw-quote-'))
  dirs.push(dir)
  return createMarketCandlesStore(join(dir, 'market-candles.sqlite'))
}

function payload(overrides: Record<string, unknown> = {}): unknown {
  return {
    symbol: 'AAPL',
    name: 'Apple Inc.',
    exchange: 'NASDAQ',
    currency: 'USD',
    datetime: '2026-12-22',
    timestamp: Math.floor((NOW - 90_000) / 1000),
    last_quote_at: Math.floor((NOW - 90_000) / 1000),
    open: '100',
    high: '103',
    low: '99',
    close: '102',
    previous_close: '100',
    volume: '12345',
    ...overrides
  }
}

function serviceWith(input: {
  nowMs?: () => number
  session?: UsEquitySessionReading
  fetch?: (url: string) => Promise<Readonly<{ status: number; body: unknown }>>
  credential?: () => string | undefined
  sourceEnabled?: boolean
  preloadTake?: number
  existingStore?: ReturnType<typeof createMarketCandlesStore>
} = {}) {
  const store = input.existingStore ?? storeAt()
  const now = input.nowMs ?? (() => NOW)
  const calls: string[] = []
  const limiter = createMarketCandlesRateLimiter({ store, now })
  for (let index = 0; index < (input.preloadTake ?? 0); index += 1) limiter.take('twelve-data-market')
  const fetchImpl = input.fetch
  const client = createTwelveDataQuoteClient({
    fetch: async (url) => {
      calls.push(url)
      return fetchImpl === undefined ? { status: 200, body: payload() } : fetchImpl(url)
    }
  })
  const service = createUsEquityQuoteService({
    store,
    limiter,
    client,
    now,
    credential: input.credential ?? (() => 'k'),
    sessionOf: () => input.session ?? REGULAR,
    ...(input.sourceEnabled === undefined ? {} : { sourceEnabled: input.sourceEnabled })
  })
  return { service, calls, store }
}

describe('美股报价：按需缓存与四态', () => {
  it('报价按价格与昨收算涨跌，第二次提问在 60 秒内不再外呼', async () => {
    const { service, calls } = serviceWith({
      fetch: async () => ({ status: 200, body: payload({ last_quote_at: Math.floor(NOW / 1000) - 30 }) })
    })
    const first = await service.quote('AAPL')
    const second = await service.quote('AAPL')
    expect(calls).toHaveLength(1)
    expect(first.state).toBe('delayed')
    expect(first.session).toBe('regular')
    expect(first.quote).toMatchObject({ price: 102, change: 2, previousClose: 100, volume: 12345, currency: 'USD' })
    expect(first.quote?.changePercent).toBeCloseTo(2, 6)
    expect(first.sourceIds).toEqual(['twelve-data-market'])
    expect(typeof first.fetchedAtMs).toBe('number')
    expect(second.quote).toEqual(first.quote)
    expect(first.failureCode).toBeUndefined()
  })

  it('TTL 过 60 秒后再问才会外呼；休市期缓存到下一时段', async () => {
    let clock = NOW
    const { service, calls } = serviceWith({
      nowMs: () => clock,
      fetch: async () => ({ status: 200, body: payload({ last_quote_at: Math.floor(NOW / 1000) - 30 }) })
    })
    await service.quote('AAPL')
    clock = NOW + 61_000
    await service.quote('AAPL')
    expect(calls).toHaveLength(2)

    let closedClock = NOW + 3600_000
    const closed = serviceWith({
      nowMs: () => closedClock,
      session: CLOSED,
      fetch: async () => ({ status: 200, body: payload({ last_quote_at: Math.floor((NOW - 7200_000) / 1000) }) })
    })
    const firstClosed = await closed.service.quote('AAPL')
    closedClock += 3600_000
    const secondClosed = await closed.service.quote('AAPL')
    expect(closed.calls).toHaveLength(1)
    expect(firstClosed.state).toBe('delayed')
    expect(firstClosed.delayReason).toBe('market-closed')
    expect(secondClosed.quote).toEqual(firstClosed.quote)
  })

  it('交易时段内超过延时窗口是 stale；源不给时刻也是 stale，不冒充 fresh', async () => {
    const stale = serviceWith({
      fetch: async () => ({ status: 200, body: payload({ last_quote_at: Math.floor((NOW - 10 * 60_000) / 1000) }) })
    })
    const staleResult = await stale.service.quote('AAPL')
    expect(staleResult.state).toBe('stale')
    expect(staleResult.quote?.price).toBe(102)

    const noAsOf = serviceWith({
      fetch: async () => {
        const { last_quote_at: _ignored, timestamp: _alsoIgnored, ...rest } = payload() as Record<string, unknown>
        return { status: 200, body: rest }
      }
    })
    const noAsOfResult = await noAsOf.service.quote('AAPL')
    expect(noAsOfResult.state).toBe('stale')
    expect(noAsOfResult.quote?.asOfMs).toBeUndefined()
  })

  it('live 只在源声明实时、盘中、且时刻足够新时成立', () => {
    const base = {
      hasQuote: true,
      asOfMs: NOW,
      nowMs: NOW,
      realtime: true,
      delayMinutes: 0,
      refreshIntervalMs: 60_000,
      session: 'regular' as const
    }
    expect(evaluateEquityQuoteFreshness(base).state).toBe('live')
    expect(evaluateEquityQuoteFreshness({ ...base, realtime: false }).state).toBe('delayed')
    expect(evaluateEquityQuoteFreshness({ ...base, session: 'pre-market' }).state).toBe('delayed')
    expect(evaluateEquityQuoteFreshness({ ...base, asOfMs: NOW - 61_000 }).state).toBe('delayed')
    expect(evaluateEquityQuoteFreshness({ ...base, asOfMs: undefined }).state).toBe('stale')
    expect(evaluateEquityQuoteFreshness({ ...base, hasQuote: false }).state).toBe('unavailable')
    expect(evaluateEquityQuoteFreshness({ ...base, session: 'closed' })).toEqual({ state: 'delayed', delayReason: 'market-closed' })
  })
})

describe('美股报价：拿不到与确实为空分开', () => {
  it('池外品种、源关闭、无凭据、超频都不发 HTTP，且各有自己的码', async () => {
    const outOfPool = serviceWith()
    const outResult = await outOfPool.service.quote('IBM')
    expect(outResult).toMatchObject({ state: 'unavailable', failureCode: 'symbol-not-in-pool' })
    expect(outResult.quote).toBeUndefined()
    expect(outOfPool.calls).toHaveLength(0)

    const disabled = serviceWith({ sourceEnabled: false })
    expect(await disabled.service.quote('AAPL')).toMatchObject({ state: 'unavailable', failureCode: 'source-disabled' })
    expect(disabled.calls).toHaveLength(0)

    const noKey = serviceWith({ credential: () => undefined })
    expect(await noKey.service.quote('AAPL')).toMatchObject({ state: 'unavailable', failureCode: 'credential-invalid' })
    expect(noKey.calls).toHaveLength(0)

    const limited = serviceWith({ preloadTake: 8 })
    expect(await limited.service.quote('AAPL')).toMatchObject({ state: 'unavailable', failureCode: 'provider-rate-limited' })
    expect(limited.calls).toHaveLength(0)
  })

  it('源返回成功但没有价格：unavailable + no-quote-at-source（确实为空，不是网络失败）', async () => {
    const empty = serviceWith({
      fetch: async () => ({ status: 200, body: { symbol: 'AAPL', status: 'ok' } })
    })
    const result = await empty.service.quote('AAPL')
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'no-quote-at-source' })
    expect(result.quote).toBeUndefined()
  })

  it('拉取失败但本地有旧报价：仍给旧值、带状态与 failureCode，不写成成功刷新', async () => {
    let fail = false
    let clock = NOW
    const { service } = serviceWith({
      nowMs: () => clock,
      fetch: async () => (fail ? { status: 500, body: {} } : { status: 200, body: payload({ last_quote_at: Math.floor(NOW / 1000) }) })
    })
    const first = await service.quote('AAPL')
    expect(first.state).toBe('delayed')
    clock = NOW + 120_000
    fail = true
    const second = await service.quote('AAPL')
    expect(second.quote?.price).toBe(102)
    expect(second.failureCode).toBe('provider-unavailable')
    expect(second.caveats).toContain('refresh-failed')
  })

  it('限流与采集共用同一个 provider 级计数（同一份 store）', async () => {
    const first = serviceWith()
    await first.service.quote('AAPL')
    expect(first.store.meta(`rate:twelve-data-market:day:${new Date(NOW).toISOString().slice(0, 10)}`)).toBe('1')
  })
})

describe('交易时段真实时钟', () => {
  it('周二盘中判成 regular，周末判成 closed-holiday', () => {
    expect(usEquitySessionAt(NOW).session).toBe('regular')
    expect(usEquitySessionAt(Date.parse('2026-12-19T17:00:00Z')).session).toBe('closed-holiday')
  })
})
