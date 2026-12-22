import type { MarketCandlesRateLimiter } from './marketCandlesRateLimiter'
import type { MarketCandlesStore } from './marketCandlesStore'
import { providerOf } from './marketCandlesProviderPolicy'
import type { TwelveDataQuoteClient, EquityQuote, EquityQuoteFailureCode } from './twelveDataQuoteClient'
import { isUsEquitySymbol } from './usEquityUniverse'
import {
  isActiveUsEquitySession,
  usEquitySessionAt,
  type UsEquitySession,
  type UsEquitySessionReading
} from './usEquitySession'

/**
 * 美股个股报价的唯一服务：查询本地缓存 → 判断要不要补 → 限流 → 打一次第三方 → 记缓存。
 * 报价不落 K 线表、不存历史，只在 `market_candles_meta` 留最新一条与取得时刻。
 * 报价 TTL：交易时钟内 60 秒；休市/假日缓存到下一时段（6 小时）——省免费额度，不反复问收盘价。
 */
export type MarketQuoteState = 'live' | 'delayed' | 'stale' | 'unavailable'
export type QuoteDelayReason = 'provider-delay' | 'market-closed'

export type EquityQuoteResult = Readonly<{
  state: MarketQuoteState
  symbol: string
  session: UsEquitySession
  closureKind?: 'weekend' | 'holiday' | 'overnight'
  earlyClose?: boolean
  calendarBasis: 'source' | 'rule'
  delayReason?: QuoteDelayReason
  quote?: EquityQuote
  fetchedAtMs?: number
  sourceIds: readonly string[]
  failureCode?: EquityQuoteFailureCode | 'symbol-not-in-pool' | 'source-disabled'
  caveats: readonly string[]
}>

export type QuoteFreshnessInput = Readonly<{
  hasQuote: boolean
  asOfMs?: number
  nowMs: number
  realtime: boolean
  delayMinutes: number
  refreshIntervalMs: number
  session: UsEquitySession
}>

/** 报价新鲜度判读的唯一纯函数：live / delayed / stale / unavailable 四态只在这里定。 */
export function evaluateEquityQuoteFreshness(input: QuoteFreshnessInput): Readonly<{
  state: MarketQuoteState
  delayReason?: QuoteDelayReason
}> {
  if (!input.hasQuote) return Object.freeze({ state: 'unavailable' as const })
  if (input.asOfMs === undefined || !Number.isFinite(input.asOfMs)) {
    return Object.freeze({ state: 'stale' as const })
  }
  if (input.session === 'closed' || input.session === 'closed-holiday') {
    return Object.freeze({ state: 'delayed' as const, delayReason: 'market-closed' as const })
  }
  const ageMs = Math.max(0, input.nowMs - input.asOfMs)
  if (
    input.realtime &&
    input.session === 'regular' &&
    ageMs <= input.refreshIntervalMs
  ) {
    return Object.freeze({ state: 'live' as const })
  }
  const delayWindowMs = input.delayMinutes * 60_000 + 2 * input.refreshIntervalMs
  if (ageMs <= delayWindowMs) {
    return Object.freeze({
      state: 'delayed' as const,
      ...(input.delayMinutes > 0 ? { delayReason: 'provider-delay' as const } : {})
    })
  }
  return Object.freeze({ state: 'stale' as const })
}

type CachedQuote = Readonly<{
  quote: EquityQuote
  fetchedAtMs: number
  sourceId: string
}>

export const equityQuotePolicy = Object.freeze({
  providerId: 'twelve-data-market',
  refreshIntervalMs: 60_000,
  closedTtlMs: 6 * 60 * 60 * 1000,
  maxBodyBytes: 512 * 1024,
} as const)

const cacheKeyOf = (providerId: string, symbol: string): string => `quote:${providerId}:${symbol}`

function readCached(store: Pick<MarketCandlesStore, 'meta'>, providerId: string, symbol: string): CachedQuote | undefined {
  const raw = store.meta(cacheKeyOf(providerId, symbol))
  if (raw === undefined) return undefined
  try {
    const parsed = JSON.parse(raw) as Partial<CachedQuote>
    if (typeof parsed.fetchedAtMs !== 'number' || typeof parsed.sourceId !== 'string') return undefined
    if (typeof parsed.quote !== 'object' || parsed.quote === null || typeof parsed.quote.price !== 'number') return undefined
    return { quote: parsed.quote, fetchedAtMs: parsed.fetchedAtMs, sourceId: parsed.sourceId }
  } catch {
    return undefined
  }
}

export function createUsEquityQuoteService(input: Readonly<{
  store: MarketCandlesStore
  limiter: MarketCandlesRateLimiter
  client: TwelveDataQuoteClient
  credential: () => string | undefined
  now: () => number
  sessionOf?: (atMs: number) => UsEquitySessionReading
  /** 源开关：关掉时一个外呼都不发，也不把旧报价当新报价。 */
  sourceEnabled?: boolean
}>) {
  const sessionOf = input.sessionOf ?? ((atMs: number) => usEquitySessionAt(atMs))

  function baseResult(
    symbol: string, session: UsEquitySessionReading, rest: Partial<EquityQuoteResult>
  ): EquityQuoteResult {
    return Object.freeze({
      state: rest.state ?? 'unavailable',
      symbol,
      session: session.session,
      ...(session.closureKind === undefined ? {} : { closureKind: session.closureKind }),
      ...(session.earlyClose === undefined ? {} : { earlyClose: session.earlyClose }),
      calendarBasis: session.calendarBasis,
      ...(rest.delayReason === undefined ? {} : { delayReason: rest.delayReason }),
      ...(rest.quote === undefined ? {} : { quote: rest.quote }),
      ...(rest.fetchedAtMs === undefined ? {} : { fetchedAtMs: rest.fetchedAtMs }),
      sourceIds: rest.sourceIds ?? [equityQuotePolicy.providerId],
      ...(rest.failureCode === undefined ? {} : { failureCode: rest.failureCode }),
      caveats: rest.caveats ?? []
    })
  }

  function resultFromCached(
    symbol: string, session: UsEquitySessionReading, cached: CachedQuote,
    failureCode?: EquityQuoteResult['failureCode'], nowMs?: number
  ): EquityQuoteResult {
    const provider = providerOf(equityQuotePolicy.providerId)!
    const freshness = evaluateEquityQuoteFreshness({
      hasQuote: true,
      asOfMs: cached.quote.asOfMs,
      nowMs: nowMs ?? input.now(),
      realtime: provider.realtime,
      delayMinutes: provider.delayMinutes,
      refreshIntervalMs: equityQuotePolicy.refreshIntervalMs,
      session: session.session
    })
    return baseResult(symbol, session, {
      state: freshness.state,
      ...(freshness.delayReason === undefined ? {} : { delayReason: freshness.delayReason }),
      quote: cached.quote,
      fetchedAtMs: cached.fetchedAtMs,
      ...(failureCode === undefined ? {} : { failureCode }),
      caveats: failureCode === undefined ? [] : ['refresh-failed']
    })
  }

  async function quote(symbolInput: string): Promise<EquityQuoteResult> {
    const nowMs = input.now()
    const session = sessionOf(nowMs)
    const symbol = symbolInput.trim().toUpperCase()
    if (!isUsEquitySymbol(symbol)) {
      return baseResult(symbol, session, {
        state: 'unavailable',
        failureCode: 'symbol-not-in-pool',
        caveats: ['symbol-not-in-pool']
      })
    }
    if (input.sourceEnabled === false) {
      return baseResult(symbol, session, {
        state: 'unavailable',
        failureCode: 'source-disabled',
        caveats: ['source-disabled']
      })
    }
    const provider = providerOf(equityQuotePolicy.providerId)!
    const cached = readCached(input.store, provider.providerId, symbol)
    const ttlMs = isActiveUsEquitySession(session.session)
      ? equityQuotePolicy.refreshIntervalMs
      : equityQuotePolicy.closedTtlMs
    if (cached !== undefined && nowMs - cached.fetchedAtMs < ttlMs) {
      return resultFromCached(symbol, session, cached, undefined, nowMs)
    }

    const credential = input.credential()
    if (credential === undefined || credential.length === 0) {
      if (cached !== undefined) return resultFromCached(symbol, session, cached, 'credential-invalid', nowMs)
      return baseResult(symbol, session, {
        state: 'unavailable',
        failureCode: 'credential-invalid',
        caveats: ['credential-invalid']
      })
    }
    const verdict = input.limiter.take(provider.providerId)
    if (!verdict.ok) {
      if (cached !== undefined) return resultFromCached(symbol, session, cached, verdict.code, nowMs)
      return baseResult(symbol, session, {
        state: 'unavailable',
        failureCode: verdict.code,
        caveats: ['provider-rate-limited']
      })
    }
    const fetched = await input.client.fetchQuote({ provider, symbol, credential })
    if (!fetched.ok) {
      if (cached !== undefined) return resultFromCached(symbol, session, cached, fetched.code, nowMs)
      return baseResult(symbol, session, {
        state: 'unavailable',
        failureCode: fetched.code,
        caveats: [fetched.code]
      })
    }
    const next: CachedQuote = { quote: fetched.quote, fetchedAtMs: nowMs, sourceId: provider.providerId }
    input.store.setMeta(cacheKeyOf(provider.providerId, symbol), JSON.stringify(next))
    const freshness = evaluateEquityQuoteFreshness({
      hasQuote: true,
      asOfMs: fetched.quote.asOfMs,
      nowMs,
      realtime: provider.realtime,
      delayMinutes: provider.delayMinutes,
      refreshIntervalMs: equityQuotePolicy.refreshIntervalMs,
      session: session.session
    })
    return baseResult(symbol, session, {
      state: freshness.state,
      ...(freshness.delayReason === undefined ? {} : { delayReason: freshness.delayReason }),
      quote: fetched.quote,
      fetchedAtMs: nowMs
    })
  }

  return { quote }
}

export type UsEquityQuoteService = ReturnType<typeof createUsEquityQuoteService>
