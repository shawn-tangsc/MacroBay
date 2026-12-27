/**
 * 统一同源价契约（辰龙技术契约 §2.7.1，2026-12-23）。纯类型，无实现：
 * - `readInstrumentPriceAt` 取 `close <= at` 的最近一根已收盘 5m bar（执行 / 到期 / 复盘）；
 * - `readLiveInstrumentPrice` 取同源当前点价（现价 / 浮盈 / 止损 tick）。
 *
 * 三条腿由各自 owner 实现：market-watch（币现货、美股）、derivatives（币永续标记价）；
 * 统一公开入口与按 `priceBasis.market` 的分发归 `event-trade`（B1b）。
 */
export type UsEquitySymbol =
  | 'AAPL' | 'MSFT' | 'NVDA' | 'GOOGL' | 'AMZN'
  | 'META' | 'TSLA' | 'AVGO' | 'QQQ' | 'SPY'

export type CryptoSpotPriceBasis = Readonly<{
  market: 'crypto-spot'
  instrument: 'btc' | 'eth' | 'sol'
  sourceId: 'binance-spot-market'
  venue: 'binance-spot'
  symbol: 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT'
  quoteCurrency: 'USDT'
}>

export type CryptoPerpPriceBasis = Readonly<{
  market: 'crypto-perp'
  instrument: 'btc' | 'eth'
  sourceId: 'binance-futures-positioning'
  venue: 'binance-usdm-futures'
  symbol: 'BTCUSDT' | 'ETHUSDT'
  quoteCurrency: 'USDT'
  priceKind: 'mark-price'
}>

export type UsEquityPriceBasis = Readonly<{
  market: 'us-equity'
  instrument: UsEquitySymbol
  sourceId: 'twelve-data-market'
  venue: 'nasdaq' | 'nyse-arca'
  symbol: UsEquitySymbol
  quoteCurrency: 'USD'
}>

export type PriceBasis = CryptoSpotPriceBasis | CryptoPerpPriceBasis | UsEquityPriceBasis

/**
 * 失败原因码闭集：一个原因一个码，不折成一句「没有」。
 * 值即唯一来源，`PriceFailureReason` 由它派生；各能力只转出，不另抄一份。
 */
export const PRICE_FAILURE_REASONS = Object.freeze([
  'not-wired',
  'source-disabled',
  'credential-invalid',
  'provider-rate-limited',
  'provider-unavailable',
  'symbol-not-in-pool',
  'instrument-unsupported',
  'no-quote-at-source',
  'quote-stale',
  'quote-closed',
  'quote-pre-session',
  'session-closed',
  'window-crosses-close',
  'session-unknown',
  'session-unsupported',
  'no-bar-at-or-before',
  'bar-too-old',
  'before-retention',
  'mark-price-unavailable',
  'storage-unavailable'
] as const)

export type PriceFailureReason = (typeof PRICE_FAILURE_REASONS)[number]

/** 读口能返回的时段闭集（`continuous` 只给 24/7 的币）。 */
export type InstrumentPriceSession = 'continuous' | 'pre-market' | 'regular' | 'after-hours'

export type InstrumentPriceAtReading =
  | Readonly<{
    ok: true
    price: number
    observedAt: string
    resolution: '5m'
    session: InstrumentPriceSession
    sourceId: string
    symbol: string
    priceBasis: PriceBasis
  }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export type LiveInstrumentPriceReading =
  | Readonly<{
    ok: true
    price: number
    observedAt: string
    resolution: 'last' | 'mark' | 'quote'
    dataState: 'live' | 'delayed'
    session: InstrumentPriceSession
    sourceId: string
    symbol: string
    priceBasis: PriceBasis
  }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export type InstrumentPriceAtInput = Readonly<{
  priceBasis: PriceBasis
  at: string
  toleranceMs?: number
  /** 入口 / 等确认用：给了就校验 `at + windowMs` 仍在同一交易日可报价时段内（§2.7.4）。 */
  windowMs?: number
}>

export type LiveInstrumentPriceInput = Readonly<{ priceBasis: PriceBasis }>

export type InstrumentPriceReader = Readonly<{
  readInstrumentPriceAt: (input: InstrumentPriceAtInput) => Promise<InstrumentPriceAtReading>
  readLiveInstrumentPrice: (input: LiveInstrumentPriceInput) => Promise<LiveInstrumentPriceReading>
}>
