import type {
  InstrumentPriceAtInput,
  InstrumentPriceAtReading,
  InstrumentPriceSession,
  LiveInstrumentPriceInput,
  LiveInstrumentPriceReading,
  PriceFailureReason,
  UsEquityPriceBasis
} from '@capabilities/shared-contracts'

import type { PriceCandlesAccess } from './priceCandlesAccess'
import { marketCandlesProviders } from './marketCandlesProviderPolicy'
import type { EquityQuoteResult } from './usEquityQuote'
import { usEquityInstrumentOf } from './usEquityUniverse'
import { isActiveUsEquitySession, type UsEquitySessionReading } from './usEquitySession'

/**
 * 美股同源价腿（辰龙 §2.7）：`readUsEquityPriceAt` 取 5m 已收盘 bar + 时段门；
 * `readUsEquityLivePrice` 用同源 `/quote`（不拿昨收或 5m bar 顶）。
 *
 * 盘前 / 盘后 5m 已实测：Twelve Data Basic key 的 `time_series` 带 `prepost=true` 返回 403，
 * 不带 prepost 只返回常规时段 bar，所以这两段时点价明确回 `session-unsupported`，不跨时段补。
 */
const FIVE_MINUTES_MS = 5 * 60_000
const DEFAULT_TOLERANCE_MS = FIVE_MINUTES_MS
/** 用 1 小时回看区分「没有 bar」与「最近一根太旧」，同时不扩大外呼。 */
const LOOKBACK_MS = 60 * 60_000
const DAY_MS = 24 * 60 * 60_000

const fail = (reason: PriceFailureReason, retryAt?: string): { ok: false; reason: PriceFailureReason; retryAt?: string } =>
  Object.freeze({ ok: false as const, reason, ...(retryAt === undefined ? {} : { retryAt }) })

function basisFailure(basis: UsEquityPriceBasis): PriceFailureReason | undefined {
  if (basis.market !== 'us-equity') return 'instrument-unsupported'
  if (basis.sourceId !== 'twelve-data-market' || basis.quoteCurrency !== 'USD') return 'instrument-unsupported'
  const instrument = usEquityInstrumentOf(basis.symbol)
  if (instrument === undefined) return 'symbol-not-in-pool'
  if (basis.instrument !== basis.symbol) return 'instrument-unsupported'
  const expectedVenue = instrument.exchange === 'Nasdaq' ? 'nasdaq' : 'nyse-arca'
  if (basis.venue !== expectedVenue) return 'instrument-unsupported'
  return undefined
}

function candleFailureOf(code: string): PriceFailureReason {
  switch (code) {
    case 'provider-rate-limited': return 'provider-rate-limited'
    case 'credential-invalid': return 'credential-invalid'
    case 'source-disabled': return 'source-disabled'
    case 'symbol-not-in-pool': return 'symbol-not-in-pool'
    case 'instrument-unsupported':
    case 'interval-unsupported': return 'instrument-unsupported'
    case 'before-retention': return 'before-retention'
    case 'no-bars-in-range': return 'no-bar-at-or-before'
    case 'storage-not-permitted': return 'storage-unavailable'
    default: return 'provider-unavailable'
  }
}

function quoteFailureOf(result: EquityQuoteResult): PriceFailureReason {
  switch (result.failureCode) {
    case 'symbol-not-in-pool': return 'symbol-not-in-pool'
    case 'source-disabled': return 'source-disabled'
    case 'credential-invalid': return 'credential-invalid'
    case 'provider-rate-limited': return 'provider-rate-limited'
    case 'provider-unavailable': return 'provider-unavailable'
    case 'no-quote-at-source': return 'no-quote-at-source'
    case 'instrument-unsupported': return 'instrument-unsupported'
    default: return 'quote-stale'
  }
}

function toleranceOf(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value) || value < 0) return DEFAULT_TOLERANCE_MS
  return value
}

export function createUsEquityPriceLeg(access: PriceCandlesAccess) {
  function sessionFailure(atMs: number): { reason: PriceFailureReason } | { session: UsEquitySessionReading } {
    const session = access.sessionAt(atMs)
    if (session.session === 'closed' || session.session === 'closed-holiday') return { reason: 'session-closed' }
    if (session.session === 'unknown') return { reason: 'session-unknown' }
    if (!isActiveUsEquitySession(session.session)) return { reason: 'session-closed' }
    return { session }
  }

  async function readAt(input: InstrumentPriceAtInput): Promise<InstrumentPriceAtReading> {
    const basis = input.priceBasis as UsEquityPriceBasis
    const basisIssue = basisFailure(basis)
    if (basisIssue !== undefined) return fail(basisIssue)
    const atMs = Date.parse(input.at)
    if (!Number.isFinite(atMs)) return fail('session-unknown')
    const current = sessionFailure(atMs)
    if ('reason' in current) return fail(current.reason)
    if (current.session.session === 'pre-market' || current.session.session === 'after-hours') {
      return fail('session-unsupported')
    }
    if (input.windowMs !== undefined && Number.isFinite(input.windowMs) && input.windowMs > 0) {
      const endMs = atMs + input.windowMs
      const end = access.sessionAt(endMs)
      if (end.session === 'unknown') return fail('session-unknown')
      if (end.session === 'closed' || end.session === 'closed-holiday' ||
        !isActiveUsEquitySession(end.session) || end.sessionDate !== current.session.sessionDate) {
        return fail('window-crosses-close')
      }
    }
    const tolerance = toleranceOf(input.toleranceMs)
    const lookback = Math.max(tolerance + FIVE_MINUTES_MS, LOOKBACK_MS)
    const nowMs = access.now()
    const lookbackDays = marketCandlesProviders[basis.sourceId]?.lookbackDays['5m'] ?? 0
    const earliestAllowed = nowMs - lookbackDays * DAY_MS
    if (atMs < earliestAllowed) return fail('before-retention')
    const fromMs = Math.max(atMs - lookback, earliestAllowed)
    let result: Awaited<ReturnType<PriceCandlesAccess['get']>>
    try {
      result = await access.get({
        symbol: basis.symbol,
        interval: '5m',
        fromMs,
        toMs: atMs
      })
    } catch {
      return fail('storage-unavailable')
    }
    const candles = result.candles
      .filter(candle => candle.openMs + FIVE_MINUTES_MS <= atMs && candle.openMs + FIVE_MINUTES_MS <= nowMs)
      .sort((left, right) => right.openMs - left.openMs)
    const latest = candles[0]
    if (latest === undefined) {
      if (result.failureCode !== undefined) return fail(candleFailureOf(result.failureCode))
      if (result.state === 'unavailable') return fail('provider-unavailable')
      return fail('no-bar-at-or-before')
    }
    const closeAt = latest.openMs + FIVE_MINUTES_MS
    if (atMs - closeAt > tolerance) {
      if (result.failureCode !== undefined && result.state !== 'available') {
        return fail(candleFailureOf(result.failureCode))
      }
      return fail('bar-too-old')
    }
    if (result.failureCode !== undefined && result.state !== 'available') {
      return fail(candleFailureOf(result.failureCode))
    }
    const barSession = access.sessionAt(closeAt)
    if (barSession.session === 'unknown') return fail('session-unknown')
    if (!isActiveUsEquitySession(barSession.session)) return fail('session-closed')
    return Object.freeze({
      ok: true as const,
      price: latest.close,
      observedAt: new Date(closeAt).toISOString(),
      resolution: '5m' as const,
      session: barSession.session as InstrumentPriceSession,
      sourceId: basis.sourceId,
      symbol: basis.symbol,
      priceBasis: basis
    })
  }

  async function readLive(input: LiveInstrumentPriceInput): Promise<LiveInstrumentPriceReading> {
    const basis = input.priceBasis as UsEquityPriceBasis
    const basisIssue = basisFailure(basis)
    if (basisIssue !== undefined) return fail(basisIssue)
    const nowMs = access.now()
    const current = sessionFailure(nowMs)
    if ('reason' in current) return fail(current.reason)
    const currentSession = current.session
    let quoted: EquityQuoteResult
    try {
      quoted = await access.quote(basis.symbol)
    } catch {
      return fail('provider-unavailable')
    }
    if (quoted.state === 'unavailable') return fail(quoteFailureOf(quoted))
    if (quoted.session === 'closed' || quoted.session === 'closed-holiday') return fail('session-closed')
    if (quoted.session === 'unknown') return fail('session-unknown')
    const quote = quoted.quote
    if (quote === undefined || quote.asOfMs === undefined || !Number.isFinite(quote.asOfMs)) {
      return fail('quote-stale')
    }
    const asOfSession = access.sessionAt(quote.asOfMs)
    if (asOfSession.session === 'unknown') return fail('session-unknown')
    if (!isActiveUsEquitySession(asOfSession.session) ||
      asOfSession.session !== currentSession.session ||
      asOfSession.sessionDate !== currentSession.sessionDate) {
      return fail('quote-pre-session')
    }
    if (quoted.state === 'stale') return fail('quote-stale')
    return Object.freeze({
      ok: true as const,
      price: quote.price,
      observedAt: new Date(quote.asOfMs).toISOString(),
      resolution: 'quote' as const,
      dataState: quoted.state === 'live' ? 'live' as const : 'delayed' as const,
      session: currentSession.session as InstrumentPriceSession,
      sourceId: basis.sourceId,
      symbol: basis.symbol,
      priceBasis: basis
    })
  }

  return Object.freeze({ readAt, readLive })
}

export type UsEquityPriceLeg = ReturnType<typeof createUsEquityPriceLeg>
