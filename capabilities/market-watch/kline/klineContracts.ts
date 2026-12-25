/**
 * 行情 K 线模块（market-watch 子模块）的 IPC 契约：六档读口与画线 RPC。
 *
 * 纯数据（无 node/无 store）：渲染层可经 `@capabilities/market-watch/browser` 引用。
 */
export const MARKET_KLINE_SYMBOLS = ['BTCUSDT', 'ETHUSDT'] as const
export const MARKET_KLINE_INTERVALS = ['1m', '5m', '15m', '1h', '4h', '1d'] as const

export type MarketKlineSymbol = (typeof MARKET_KLINE_SYMBOLS)[number]
export type MarketKlineInterval = (typeof MARKET_KLINE_INTERVALS)[number]

export const MARKET_KLINE_INTERVAL_MS: Readonly<Record<MarketKlineInterval, number>> = Object.freeze({
  '1m': 60_000,
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '4h': 4 * 60 * 60_000,
  '1d': 24 * 60 * 60_000
})

/** 保留期（天）；`null` 表示永不删除。 */
export const MARKET_KLINE_RETENTION_DAYS: Readonly<Record<MarketKlineInterval, number | null>> = Object.freeze({
  '1m': 30,
  '5m': 120,
  '15m': 180,
  '1h': 730,
  '4h': 1825,
  '1d': null
})

/** P0 的 fapi 六档采集源项（market-watch 名下，与 derivatives 的 funding 源分开开关）。 */
export const MARKET_KLINE_SOURCE_ID = 'binance-futures-klines'

export const MARKET_KLINE_IPC_METHODS = Object.freeze({
  query: 'intelligence.kline.query',
  drawings: 'intelligence.kline.drawings'
} as const)

export type KlineQueryInput = Readonly<{
  symbol: MarketKlineSymbol
  interval: MarketKlineInterval
  fromMs: number
  toMs: number
}>

export type KlineBar = Readonly<{
  openMs: number
  closeMs: number
  open: number
  high: number
  low: number
  close: number
  volume: number
  sourceId: string
}>

export type KlineLastClosed = Readonly<{
  openMs: number
  closeMs: number
  close: number
  sourceId: string
  observedAtMs: number
}>

export type KlineCoverage = Readonly<{
  fromMs: number
  toMs: number
  expectedBars: number
  presentBars: number
}>

export type KlineGap = Readonly<{
  fromMs: number
  toMs: number
  missingBars: number
}>

export type KlineQuote = Readonly<{
  state: 'available' | 'unavailable'
  price?: number
  atMs?: number
  sourceId: string
  failureCode?: string
}>

export type KlineQueryResult = Readonly<{
  state: 'available' | 'empty' | 'unavailable'
  symbol: string
  interval: string
  retentionDays: number | null
  asOfMs: number
  bars: readonly KlineBar[]
  lastClosed?: KlineLastClosed
  nextCloseMs?: number
  coverage: KlineCoverage
  gaps: readonly KlineGap[]
  failureCode?: string
  caveats: readonly string[]
  quote: KlineQuote
}>

export type UserDrawingAnchor = Readonly<{ timeMs: number; price: string }>
export type UserDrawingKind = 'horizontal' | 'trend-line'
export type UserDrawing = Readonly<{
  id: string
  origin: 'user'
  symbol: MarketKlineSymbol
  kind: UserDrawingKind
  anchors: readonly UserDrawingAnchor[]
  createdAtMs: number
  updatedAtMs: number
}>

export type KlineDrawingsInput =
  | Readonly<{ action: 'list'; symbol: MarketKlineSymbol }>
  | Readonly<{ action: 'save'; drawing: unknown }>
  | Readonly<{ action: 'delete'; id: string }>

export type KlineDrawingsResult = Readonly<{
  state: 'available' | 'unavailable'
  drawings: readonly UserDrawing[]
  aiLines: Readonly<{ state: 'not-integrated' }>
  saved?: UserDrawing
  deletedId?: string
  failureCode?: string
}>

export const KLINE_NO_BARS = 'no-bars-in-range'
export const KLINE_INVALID_REQUEST = 'invalid-request'
export const KLINE_INVALID_DRAWING = 'invalid-drawing'
export const KLINE_STORAGE_UNAVAILABLE = 'storage-unavailable'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const isSymbol = (value: unknown): value is MarketKlineSymbol =>
  typeof value === 'string' && (MARKET_KLINE_SYMBOLS as readonly string[]).includes(value)

const isInterval = (value: unknown): value is MarketKlineInterval =>
  typeof value === 'string' && (MARKET_KLINE_INTERVALS as readonly string[]).includes(value)

const isTimeMs = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

export function parseKlineQueryInput(payload: unknown): KlineQueryInput | undefined {
  if (!isRecord(payload)) return undefined
  const { symbol, interval, fromMs, toMs } = payload
  if (!isSymbol(symbol) || !isInterval(interval) || !isTimeMs(fromMs) || !isTimeMs(toMs) || fromMs > toMs) {
    return undefined
  }
  return Object.freeze({ symbol, interval, fromMs, toMs })
}

export function parseKlineDrawingsInput(payload: unknown): KlineDrawingsInput | undefined {
  if (!isRecord(payload)) return undefined
  const { action } = payload
  if (action === 'list') {
    return isSymbol(payload['symbol']) ? Object.freeze({ action: 'list' as const, symbol: payload['symbol'] }) : undefined
  }
  if (action === 'save') {
    return Object.prototype.hasOwnProperty.call(payload, 'drawing')
      ? Object.freeze({ action: 'save' as const, drawing: payload['drawing'] })
      : undefined
  }
  if (action === 'delete') {
    const id = payload['id']
    return typeof id === 'string' && id.trim().length > 0 && id.length <= 128
      ? Object.freeze({ action: 'delete' as const, id })
      : undefined
  }
  return undefined
}

export function emptyDrawingsResult(failureCode?: string): KlineDrawingsResult {
  return Object.freeze({
    state: 'unavailable' as const,
    drawings: Object.freeze([]),
    aiLines: Object.freeze({ state: 'not-integrated' as const }),
    ...(failureCode === undefined ? {} : { failureCode })
  })
}

export function unavailableKlineResult(
  payload: unknown,
  failureCode: string,
  asOfMs: number
): KlineQueryResult {
  const record = isRecord(payload) ? payload : {}
  const symbol = typeof record['symbol'] === 'string' ? record['symbol'] : ''
  const interval = typeof record['interval'] === 'string' ? record['interval'] : ''
  const fromMs = isTimeMs(record['fromMs']) ? record['fromMs'] : 0
  const toMs = isTimeMs(record['toMs']) ? record['toMs'] : 0
  const retentionDays = isInterval(interval) ? MARKET_KLINE_RETENTION_DAYS[interval] : null
  return Object.freeze({
    state: 'unavailable' as const,
    symbol,
    interval,
    retentionDays,
    asOfMs,
    bars: Object.freeze([]),
    coverage: Object.freeze({ fromMs, toMs, expectedBars: 0, presentBars: 0 }),
    gaps: Object.freeze([]),
    failureCode,
    caveats: Object.freeze([failureCode]),
    quote: Object.freeze({ state: 'unavailable' as const, sourceId: MARKET_KLINE_SOURCE_ID, failureCode })
  })
}
