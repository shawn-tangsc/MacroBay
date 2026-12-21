import { binanceXauPolicy, type BinanceXauFailureCode } from './binanceXauPolicy'

export type BinanceXauPoint = Readonly<{ atMs: number; value: number }>

export type BinanceXauKlinesResult =
  | Readonly<{ state: 'available'; points: readonly BinanceXauPoint[]; rows: number }>
  | Readonly<{ state: 'unavailable'; failureCode: BinanceXauFailureCode }>

/**
 * Parses Binance's kline rows into stored points. Only closed bars are admitted: the last row of
 * a live request is still forming, and storing it would make an unfinished price a historical
 * close. Numeric strings are accepted because Binance publishes prices as strings; an entry that
 * cannot be parsed drops that row rather than inventing a value.
 */
export function parseBinanceXauKlines(value: unknown, nowMs: number): BinanceXauKlinesResult {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const code = (value as { code?: unknown }).code
    if (code === -1121 || code === -1122 || code === '-1121' || code === '-1122') {
      return { state: 'unavailable', failureCode: 'symbol-not-supported' }
    }
    return { state: 'unavailable', failureCode: 'response-invalid' }
  }
  if (!Array.isArray(value)) return { state: 'unavailable', failureCode: 'response-invalid' }
  if (value.length > binanceXauPolicy.klineLimit + 1) return { state: 'unavailable', failureCode: 'response-invalid' }
  const byAtMs = new Map<number, number>()
  let rows = 0
  for (const row of value) {
    if (!Array.isArray(row) || row.length < 7) continue
    const openTime = Number(row[0])
    const close = Number(row[4])
    const closeTime = Number(row[6])
    if (!Number.isFinite(openTime) || !Number.isFinite(close) || !Number.isFinite(closeTime)) continue
    if (!Number.isSafeInteger(openTime) || openTime < 0 || close <= 0) continue
    if (closeTime > nowMs) continue
    rows += 1
    byAtMs.set(openTime, close)
  }
  const points = [...byAtMs.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([atMs, close]) => Object.freeze({ atMs, value: close }))
  return { state: 'available', points, rows }
}
