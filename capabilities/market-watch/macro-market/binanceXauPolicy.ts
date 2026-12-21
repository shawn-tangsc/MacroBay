/**
 * Binance XAU market data: the gold leg is read from the exchange instead of the licensed macro
 * provider. The perpetual contract is the primary price; the spot market is the fallback when the
 * contract is disabled or fails. Both are public, keyless feeds on the same five-minute grid.
 *
 * Only one writer owns the `xau-usd` series: the contract and the spot market are two market
 * feeds for one instrument, never two opinions stored side by side. The collector picks one per
 * tick and writes its closes; the live stream also prefers the contract and falls back to spot.
 */
import { macroMarketPolicy } from './macroMarketPolicy'

export const binanceXauPolicy = Object.freeze({
  version: 'binanceXau.v1',
  futuresSourceId: 'binance-xau-futures',
  spotSourceId: 'binance-xau-spot',
  symbol: 'XAUUSDT',
  series: macroMarketPolicy.series.gold,
  interval: '5m' as const,
  intervalMs: 5 * 60_000,
  klineLimit: 1000,
  backfillPages: 3,
  /** A gap longer than this asks for the deep page again even when the stored span is not thin. */
  staleGapMs: 60 * 60_000,
  maxBodyBytes: 2 * 1024 * 1024,
  timeoutMs: 20_000,
  endpoints: Object.freeze({
    futuresBaseUrl: 'https://fapi.binance.com',
    spotBaseUrl: 'https://api.binance.com',
    futuresKlinesPath: '/fapi/v1/klines',
    spotKlinesPath: '/api/v3/klines',
    futuresStreamUrl: 'wss://fstream.binance.com/ws/xauusdt@aggTrade',
    spotStreamUrl: 'wss://stream.binance.com:9443/ws/xauusdt@trade'
  } as const),
  notes: Object.freeze({
    lastRunAtMs: 'binanceXau.lastRunAtMs',
    lastPlan: 'binanceXau.lastPlan',
    lastMarket: 'binanceXau.lastMarket',
    lastOutcome: 'binanceXau.lastOutcome',
    lastFailureCode: 'binanceXau.lastFailureCode'
  } as const),
  failureCodes: Object.freeze([
    'transport-unavailable', 'response-invalid', 'symbol-not-supported'
  ] as const)
})

export type BinanceXauMarket = 'futures' | 'spot'
export type BinanceXauFailureCode = typeof binanceXauPolicy.failureCodes[number]
