/**
 * 币永续标记价读口契约（辰龙同源价 B1a，2026-12-24）。
 *
 * 统一形状按《辰龙-事件驱动策略师-技术契约-2026-12-23》§2.7：
 * - `readPerpMarkPriceAt`：时点执行价，取 close ≤ at 的最近一根已收盘 5m 标记价 K 线，
 *   不看未来 bar、超过容差即 missing；绝不拿合约成交 K 线或持仓表收盘价顶标记价。
 * - `readPerpMarkPrice`：现价，取 `premiumIndex.markPrice`，`observedAt` 用源 `time`；
 *   源时间缺失或超过新鲜阈值回 `quote-stale`，不拿旧价顶。
 * 失败一律是 §2.7.6 的闭集原因码，不返回 undefined。
 */

export type PerpMarkPriceAsset = 'btc' | 'eth'

export type CryptoPerpPriceBasis = Readonly<{
  market: 'crypto-perp'
  instrument: PerpMarkPriceAsset
  sourceId: 'binance-futures-positioning'
  venue: 'binance-usdm-futures'
  symbol: 'BTCUSDT' | 'ETHUSDT'
  quoteCurrency: 'USDT'
  priceKind: 'mark-price'
}>

/** §2.7.6 失败原因码闭集（与统一读口共用一套，不另造近义词）。 */
export const PRICE_FAILURE_REASONS = [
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
] as const

export type PriceFailureReason = (typeof PRICE_FAILURE_REASONS)[number]

export type PerpMarkPriceAtReading =
  | Readonly<{
      ok: true
      price: number
      observedAt: string
      resolution: '5m'
      session: 'continuous'
      sourceId: 'binance-futures-positioning'
      symbol: 'BTCUSDT' | 'ETHUSDT'
      priceBasis: CryptoPerpPriceBasis
    }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export type PerpMarkPriceLiveReading =
  | Readonly<{
      ok: true
      price: number
      observedAt: string
      resolution: 'mark'
      dataState: 'live' | 'delayed'
      session: 'continuous'
      sourceId: 'binance-futures-positioning'
      symbol: 'BTCUSDT' | 'ETHUSDT'
      priceBasis: CryptoPerpPriceBasis
    }>
  | Readonly<{ ok: false; reason: PriceFailureReason; retryAt?: string }>

export type PerpMarkPriceReader = Readonly<{
  /** 时点执行价：close ≤ at 的最近一根已收盘 5m 标记价 K 线；默认容差 5 分钟。 */
  readPerpMarkPriceAt: (input: Readonly<{
    priceBasis: CryptoPerpPriceBasis
    at: string
    toleranceMs?: number
  }>) => Promise<PerpMarkPriceAtReading>
  /** 现价：同源同品种的当前标记价；只供现价 / 纸面浮盈 / 止损 tick。 */
  readPerpMarkPrice: (input: Readonly<{ priceBasis: CryptoPerpPriceBasis }>) => Promise<PerpMarkPriceLiveReading>
}>

export const perpMarkPricePolicy = Object.freeze({
  sourceId: 'binance-futures-positioning' as const,
  venue: 'binance-usdm-futures' as const,
  quoteCurrency: 'USDT' as const,
  symbols: Object.freeze({ btc: 'BTCUSDT', eth: 'ETHUSDT' } as const),
  endpoints: Object.freeze({
    /** 标记价与当期费率：只取 markPrice / time，不拿 lastFundingRate 当价。 */
    premiumIndex: 'https://fapi.binance.com/fapi/v1/premiumIndex',
    /** 标记价 5m K 线（不是合约成交 K 线 /fapi/v1/klines）。 */
    markPriceKlines: 'https://fapi.binance.com/fapi/v1/markPriceKlines'
  }),
  barMs: 5 * 60 * 1_000,
  defaultToleranceMs: 5 * 60 * 1_000,
  /** 现价短缓存（§2.7.5 建议 ≤ 5 秒；形状不变）。 */
  liveCacheTtlMs: 5_000,
  /** 源 `time` 超过这个年龄即 quote-stale，不拿旧标记价顶现价。 */
  liveFreshnessMs: 60_000,
  /** 同一时点查询的短缓存，命中则不再外呼。 */
  atCacheTtlMs: 60_000,
  /** 币 5m 热 8 天（§2.7.7）：早于这个窗口的 at 回 before-retention，不请求、不拿旧 bar 顶。 */
  atRetentionMs: 8 * 24 * 60 * 60 * 1_000,
  requestTimeoutMs: 8_000,
  maximumResponseBytes: 512 * 1024,
  maximumKlineLimit: 500
})

export const PERP_MARK_PRICE_BASES: Readonly<Record<PerpMarkPriceAsset, CryptoPerpPriceBasis>> = Object.freeze({
  btc: Object.freeze({
    market: 'crypto-perp' as const,
    instrument: 'btc' as const,
    sourceId: perpMarkPricePolicy.sourceId,
    venue: perpMarkPricePolicy.venue,
    symbol: perpMarkPricePolicy.symbols.btc,
    quoteCurrency: perpMarkPricePolicy.quoteCurrency,
    priceKind: 'mark-price' as const
  }),
  eth: Object.freeze({
    market: 'crypto-perp' as const,
    instrument: 'eth' as const,
    sourceId: perpMarkPricePolicy.sourceId,
    venue: perpMarkPricePolicy.venue,
    symbol: perpMarkPricePolicy.symbols.eth,
    quoteCurrency: perpMarkPricePolicy.quoteCurrency,
    priceKind: 'mark-price' as const
  })
})

/** 资产 → 冻结用的永续标记价 priceBasis（同一笔建议全程用这一份）。 */
export function perpMarkPriceBasisOf(asset: PerpMarkPriceAsset): CryptoPerpPriceBasis {
  return PERP_MARK_PRICE_BASES[asset]
}

/** 校验一份 priceBasis 确实是本腿支持的永续标记价口径（同源、同品种）。 */
export function isCryptoPerpPriceBasis(value: unknown): value is CryptoPerpPriceBasis {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const basis = value as Record<string, unknown>
  if (basis.market !== 'crypto-perp' || basis.priceKind !== 'mark-price') return false
  if (basis.sourceId !== perpMarkPricePolicy.sourceId || basis.venue !== perpMarkPricePolicy.venue) return false
  if (basis.quoteCurrency !== perpMarkPricePolicy.quoteCurrency) return false
  if (basis.instrument !== 'btc' && basis.instrument !== 'eth') return false
  return basis.symbol === perpMarkPricePolicy.symbols[basis.instrument]
}
