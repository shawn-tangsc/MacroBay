import type { PriceCandlesResult } from '../market-candles/priceCandlesService'
import type { ReadHandlerDeps } from './readHandlerContracts'

/**
 * `get_price_candles`：按需取一段已收盘的 K 线。
 *
 * 只做「把输入翻成区间、把结果翻成可读形状」这两件事——取数、限流、落库、失败码都在
 * `priceCandlesAccess` / `priceCandlesService` 一侧，工具面不重写判据。
 *
 * 三条口径原样带到输出里：
 * 1. `state=partial` 表示**给了旧段但这次没补上**，一定同时带 `failureCode` 与 `fetchedAt`；
 * 2. **今天这根没收盘不进表**，也不因此反复外呼，所以它不出现不是缺口；
 * 3. 空数组只有 `failureCode=no-bars-in-range` 时才是「这段本来没有」，其余一律有原因码。
 */
const DATE_ONLY = 10

const isoDate = (ms: number): string => new Date(ms).toISOString().slice(0, DATE_ONLY)
const isoInstant = (ms: number): string => new Date(ms).toISOString()

export async function handleGetPriceCandles(
  input: unknown,
  deps: ReadHandlerDeps
): Promise<unknown> {
  const record = (input ?? {}) as Record<string, unknown>
  const symbol = typeof record['symbol'] === 'string' ? record['symbol'] : ''
  const interval = typeof record['interval'] === 'string' ? record['interval'] : ''
  const from = typeof record['from'] === 'string' ? Date.parse(record['from']) : Number.NaN
  const to = typeof record['to'] === 'string' ? Date.parse(record['to']) : Number.NaN
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) {
    throw new Error('price-candles-invalid-range')
  }

  const access = deps.priceCandles
  // 接线缺席要说出来：返回空数组会被读成「这段没有数据」，那是另一种缺陷。
  if (access === undefined) throw new Error('price-candles-not-wired')
  let result: PriceCandlesResult
  try {
    result = await access.get({ symbol, interval, fromMs: from, toMs: to })
  } catch {
    // 库打不开与「这段没有数据」是两件事：这里给的是「读不到」，并带上可查的 caveat。
    return {
      state: 'unavailable',
      symbol,
      interval,
      from: isoInstant(from),
      to: isoInstant(to),
      candles: [],
      sourceIds: [],
      caveats: ['market-candles-storage-unavailable']
    }
  }

  return {
    state: result.state,
    symbol: result.symbol,
    interval: result.interval,
    from: isoInstant(from),
    to: isoInstant(to),
    candles: result.candles.map((candle) => ({
      date: isoDate(candle.openMs),
      openMs: candle.openMs,
      open: candle.open,
      high: candle.high,
      low: candle.low,
      close: candle.close,
      ...(candle.volume === undefined ? {} : { volume: candle.volume }),
      observedAt: isoInstant(candle.observedAtMs)
    })),
    sourceIds: [...result.sourceIds],
    ...(result.fetchedAtMs === undefined ? {} : { fetchedAt: isoInstant(result.fetchedAtMs) }),
    ...(result.failureCode === undefined ? {} : { failureCode: result.failureCode }),
    caveats: []
  }
}
