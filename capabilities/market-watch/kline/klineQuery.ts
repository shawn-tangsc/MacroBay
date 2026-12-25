import type { MarketCandlesStore } from '../market-candles/marketCandlesStore'
import {
  KLINE_INVALID_REQUEST,
  KLINE_NO_BARS,
  MARKET_KLINE_INTERVAL_MS,
  MARKET_KLINE_RETENTION_DAYS,
  MARKET_KLINE_SOURCE_ID,
  parseKlineQueryInput,
  unavailableKlineResult,
  type KlineBar,
  type KlineGap,
  type KlineQueryResult,
  type KlineQuote
} from './klineContracts'

/**
 * 本地六档 K 线读口：只读 `market-candles.sqlite` 已落库的已收盘 bar，绝不看未来。
 *
 * 口径：
 * - 有效范围 = 请求范围 ∩ [保留期起点, 现在]；整段早于保留期 → `empty + before-retention`；
 *   部分跨保留期 → 返回可画部分并带 `retention-clipped` caveat。
 * - 断档只算「中间缺的」已收盘 bar（首根之前 / 末根之后缺失不算断档）。
 * - quote 是同一 fapi 永续的最新价，源失败只让 quote unavailable，不影响 K 线。
 */
const DAY_MS = 86_400_000

export type MarketKlineQuoteReader = (symbol: string) => Promise<KlineQuote>

export function createMarketKlineQueryService(input: Readonly<{
  store: Pick<MarketCandlesStore, 'readRange' | 'latestCandle'>
  now: () => number
  quoteReader?: MarketKlineQuoteReader
}>) {
  const now = input.now
  const sourceId = MARKET_KLINE_SOURCE_ID

  async function quoteOf(symbol: string): Promise<KlineQuote> {
    if (input.quoteReader === undefined) {
      return Object.freeze({ state: 'unavailable' as const, sourceId, failureCode: 'not-integrated' })
    }
    try {
      const quote = await input.quoteReader(symbol)
      if (quote !== null && typeof quote === 'object') return quote
      return Object.freeze({ state: 'unavailable' as const, sourceId, failureCode: 'response-invalid' })
    } catch {
      return Object.freeze({ state: 'unavailable' as const, sourceId, failureCode: 'provider-unavailable' })
    }
  }

  async function query(payload: unknown): Promise<KlineQueryResult> {
    const nowMs = now()
    const parsed = parseKlineQueryInput(payload)
    if (parsed === undefined) return unavailableKlineResult(payload, KLINE_INVALID_REQUEST, nowMs)
    const { symbol, interval, fromMs, toMs } = parsed
    const intervalMs = MARKET_KLINE_INTERVAL_MS[interval]
    const retentionDays = MARKET_KLINE_RETENTION_DAYS[interval]
    const quote = await quoteOf(symbol)
    const caveats: string[] = []
    const cutoffs = retentionDays === null ? undefined : nowMs - retentionDays * DAY_MS

    if (cutoffs !== undefined && toMs < cutoffs) {
      return Object.freeze({
        state: 'empty' as const,
        symbol, interval, retentionDays, asOfMs: nowMs,
        bars: Object.freeze([]),
        coverage: Object.freeze({
          fromMs, toMs, expectedBars: 0, presentBars: 0
        }),
        gaps: Object.freeze([]),
        failureCode: 'before-retention',
        caveats: Object.freeze(['before-retention']),
        quote
      })
    }

    let effectiveFrom = fromMs
    if (cutoffs !== undefined && effectiveFrom < cutoffs) {
      effectiveFrom = cutoffs
      caveats.push('retention-clipped')
    }
    const effectiveTo = Math.min(toMs, nowMs)
    const nextCloseMs = (Math.floor(nowMs / intervalMs) + 1) * intervalMs
    const firstOpen = Math.ceil(effectiveFrom / intervalMs) * intervalMs
    const lastOpen = Math.floor((effectiveTo - intervalMs) / intervalMs) * intervalMs
    const expectedBars = effectiveTo >= effectiveFrom && lastOpen >= firstOpen
      ? Math.floor((lastOpen - firstOpen) / intervalMs) + 1
      : 0

    if (expectedBars === 0) {
      return Object.freeze({
        state: 'empty' as const,
        symbol, interval, retentionDays, asOfMs: nowMs,
        bars: Object.freeze([]),
        nextCloseMs,
        coverage: Object.freeze({ fromMs: effectiveFrom, toMs: effectiveTo, expectedBars: 0, presentBars: 0 }),
        gaps: Object.freeze([]),
        failureCode: KLINE_NO_BARS,
        caveats: Object.freeze([...caveats, KLINE_NO_BARS]),
        quote
      })
    }

    let rawCandles: ReturnType<MarketCandlesStore['readRange']>['candles'] = []
    try {
      rawCandles = input.store.readRange(symbol, interval, firstOpen, lastOpen).candles
    } catch {
      return unavailableKlineResult(payload, 'storage-unavailable', nowMs)
    }
    const byOpen = new Map<number, (typeof rawCandles)[number]>()
    for (const candle of rawCandles) {
      if (candle.sourceId !== sourceId) continue
      if (candle.openMs < firstOpen || candle.openMs > lastOpen) continue
      if (candle.openMs + intervalMs > effectiveTo || candle.openMs + intervalMs > nowMs) continue
      const previous = byOpen.get(candle.openMs)
      if (previous === undefined || candle.observedAtMs >= previous.observedAtMs) byOpen.set(candle.openMs, candle)
    }
    const present = [...byOpen.values()].sort((left, right) => left.openMs - right.openMs)
    const bars: KlineBar[] = present.map(candle => Object.freeze({
      openMs: candle.openMs,
      closeMs: candle.openMs + intervalMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      volume: candle.volume ?? 0,
      sourceId: candle.sourceId
    }))

    const gaps: KlineGap[] = []
    if (present.length >= 2) {
      for (let index = 1; index < present.length; index += 1) {
        const previous = present[index - 1]!.openMs
        const current = present[index]!.openMs
        if (current - previous <= intervalMs) continue
        const missingStart = previous + intervalMs
        const missingBars = Math.floor((current - missingStart) / intervalMs)
        gaps.push(Object.freeze({
          fromMs: missingStart,
          toMs: current,
          missingBars
        }))
      }
    }

    let lastClosed: KlineQueryResult['lastClosed']
    try {
      const lastClosedOpen = Math.floor((nowMs - intervalMs) / intervalMs) * intervalMs
      const latest = input.store.latestCandle(symbol, interval, sourceId, lastClosedOpen)
      if (latest !== undefined && latest.openMs + intervalMs <= nowMs) {
        lastClosed = Object.freeze({
          openMs: latest.openMs,
          closeMs: latest.openMs + intervalMs,
          close: latest.close,
          sourceId: latest.sourceId,
          observedAtMs: latest.observedAtMs
        })
      }
    } catch {
      lastClosed = undefined
    }

    const state = bars.length > 0 ? 'available' as const : 'empty' as const
    return Object.freeze({
      state,
      symbol, interval, retentionDays, asOfMs: nowMs,
      bars: Object.freeze(bars),
      ...(lastClosed === undefined ? {} : { lastClosed }),
      nextCloseMs,
      coverage: Object.freeze({
        fromMs: effectiveFrom,
        toMs: effectiveTo,
        expectedBars,
        presentBars: bars.length
      }),
      gaps: Object.freeze(gaps),
      ...(state === 'empty' ? { failureCode: KLINE_NO_BARS } : {}),
      caveats: Object.freeze(state === 'empty' ? [...caveats, KLINE_NO_BARS] : caveats),
      quote
    })
  }

  return Object.freeze({ query })
}

export type MarketKlineQueryService = ReturnType<typeof createMarketKlineQueryService>
