import type { MacroMarketSeriesReading } from '../contracts/priceBasisSeriesContracts'
import { macroMarketBarSeries } from '../macro-market/marketQuoteSeries'
import { marketWatchMacroMarket } from './marketWatchRuntimeAccess'

/**
 * 宏观行情序列（美元真值 / 合成、黄金、离岸人民币、稳定币溢价）的只读口。
 *
 * 只读本能力自己的 `macro-market.sqlite`（`series()`），不做重采样、不补点、不插值；
 * 真值 DXY 另有 event-trade `queryDxyHistory`（带真值 / 合成标志），这里也给同一份序列。
 * `synthetic` 只对合成美元指数（`dxy-synthetic`）标真，绝不把合成值标成官方 ICE 指数。
 */
const macroMarketAllowedSeries: readonly string[] = Object.freeze([
  ...Object.values(macroMarketBarSeries), 'dxy-real'
])

export function readMacroMarketSeries(input: Readonly<{
  seriesId: string
  fromMs: number
  toMs: number
}>): MacroMarketSeriesReading {
  if (!macroMarketAllowedSeries.includes(input.seriesId)) {
    return Object.freeze({ ok: false, seriesId: input.seriesId, reason: 'instrument-unsupported' })
  }
  if (!Number.isSafeInteger(input.fromMs) || !Number.isSafeInteger(input.toMs) ||
    input.fromMs < 0 || input.toMs < input.fromMs) {
    return Object.freeze({ ok: false, seriesId: input.seriesId, reason: 'invalid-range' })
  }
  const access = marketWatchMacroMarket()
  if (access === undefined) return Object.freeze({ ok: false, seriesId: input.seriesId, reason: 'not-wired' })
  try {
    const points = access.store.series(input.seriesId, input.fromMs, input.toMs).map(point =>
      Object.freeze({ at: new Date(point.atMs).toISOString(), value: point.value }))
    return Object.freeze({
      ok: true,
      seriesId: input.seriesId,
      synthetic: input.seriesId === macroMarketBarSeries.dollarIndex,
      points: Object.freeze(points)
    })
  } catch {
    return Object.freeze({ ok: false, seriesId: input.seriesId, reason: 'storage-unavailable' })
  }
}
