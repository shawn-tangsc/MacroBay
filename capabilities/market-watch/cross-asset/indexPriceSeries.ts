import type { PriceSeriesCoverage, PriceSeriesPoint, PriceWindowExtremes } from '../contracts/priceBasisSeriesContracts'
import type {
  IndexPriceSeriesRange, IndexPriceSeriesReading, IndexPriceSeriesSource
} from '../contracts/indexPriceSeriesContracts'

/**
 * 纳指一行的价格级序列：从跨资产 store 已落库的 5 分钟 bar 里取真实收盘价，不查收益曲线反推。
 *
 * - 24h 画 5 分钟点（289 点）；7d 画整点收盘点（169 点：每小时最后一个收在整点上的 5m bar，
 *   就是跨资产快照 `windowStart` 口径里那根小时收盘）。点不足不补、缺口不断线。
 * - 冷层折叠后的整点 bar 收线时刻不在整点网格上（`open + 5m`），不为它造一个假整点 —— 如实缺。
 * - 高低取窗口内所有已落库 5m bar 的 high/low（含锚点那根，与跨资产快照 extremes 同口径），
 *   带高低点时点 `highAt` / `lowAt`；代理 QQQUSDT 的 volume 是成交基础量，真指数 USTEC 不报量（`null`）。
 */
export const INDEX_PRICE_SERIES_WINDOW = Object.freeze({
  '24h': Object.freeze({ intervalMs: 5 * 60_000, points: 289 }),
  '7d': Object.freeze({ intervalMs: 60 * 60_000, points: 169 })
} as const)

/** 跨资产 store 里的一根 bar（只取本模块用到的字段）。 */
export type IndexStoredBar = Readonly<{
  barOpenMs: number
  barEndMs: number
  open: string
  high: string
  low: string
  close: string
  volume: string
}>

export type IndexPriceSeriesWindow = Readonly<{
  analysisEndMs: number
  windowStartMs: number
  intervalMs: number
  points: number
}>

export function indexPriceSeriesWindow(range: IndexPriceSeriesRange, asOfMs: number): IndexPriceSeriesWindow {
  const policy = INDEX_PRICE_SERIES_WINDOW[range]
  const analysisEndMs = Math.floor(asOfMs / policy.intervalMs) * policy.intervalMs
  return Object.freeze({
    analysisEndMs,
    windowStartMs: analysisEndMs - (policy.points - 1) * policy.intervalMs,
    intervalMs: policy.intervalMs,
    points: policy.points
  })
}

type ParsedBar = Readonly<{
  closeMs: number
  high: number
  low: number
  close: number
  volume: number | null
}>

export type IndexPriceSeriesSuccess = Extract<IndexPriceSeriesReading, { ok: true }>

export function buildIndexPriceSeriesReading(input: Readonly<{
  range: IndexPriceSeriesRange
  asOf: string
  asOfMs: number
  bars: readonly IndexStoredBar[]
}> & IndexPriceSeriesSource): IndexPriceSeriesSuccess {
  const window = indexPriceSeriesWindow(input.range, input.asOfMs)
  const proxy = input.indexSource === 'proxy'
  const parsed: ParsedBar[] = []
  for (const bar of input.bars) {
    const open = Number(bar.open)
    const high = Number(bar.high)
    const low = Number(bar.low)
    const close = Number(bar.close)
    if (![open, high, low, close].every(value => Number.isFinite(value) && value > 0)) continue
    if (high < low || close > high || close < low || open > high || open < low) continue
    const rawVolume = Number(bar.volume)
    parsed.push({
      closeMs: bar.barEndMs,
      high,
      low,
      close,
      volume: proxy && Number.isFinite(rawVolume) && rawVolume >= 0 ? rawVolume : null
    })
  }
  // 点是「收线时刻正好落在窗口网格上的那些 bar」的收盘：5m 网格取 5m 点，1h 网格取整点收线的
  // 那根 5m bar（就是该小时的收盘）。同一收线时刻只留第一根。
  const byClose = new Map<number, ParsedBar>()
  for (const bar of parsed) {
    if (bar.closeMs < window.windowStartMs || bar.closeMs > window.analysisEndMs) continue
    if (bar.closeMs % window.intervalMs !== 0) continue
    if (!byClose.has(bar.closeMs)) byClose.set(bar.closeMs, bar)
  }
  const points: PriceSeriesPoint[] = [...byClose.values()]
    .sort((left, right) => left.closeMs - right.closeMs)
    .map(bar => Object.freeze({
      at: new Date(bar.closeMs).toISOString(),
      close: bar.close,
      high: bar.high,
      low: bar.low,
      volume: bar.volume
    }))
  const anchor = byClose.get(window.windowStartMs)?.close
  let extremes: PriceWindowExtremes | null = null
  if (anchor !== undefined) {
    let high = -Infinity
    let low = Infinity
    let highAt = 0
    let lowAt = 0
    for (const bar of parsed) {
      if (bar.closeMs < window.windowStartMs || bar.closeMs > window.analysisEndMs) continue
      if (bar.high > high) { high = bar.high; highAt = bar.closeMs }
      if (bar.low < low) { low = bar.low; lowAt = bar.closeMs }
    }
    if (Number.isFinite(high) && Number.isFinite(low)) {
      extremes = Object.freeze({
        high,
        low,
        anchor,
        highAt: new Date(highAt).toISOString(),
        lowAt: new Date(lowAt).toISOString()
      })
    }
  }
  const coverage: PriceSeriesCoverage = Object.freeze({
    count: points.length,
    expectedCount: window.points,
    complete: points.length === window.points
  })
  return Object.freeze({
    ok: true as const,
    instrument: 'index' as const,
    range: input.range,
    asOf: input.asOf,
    analysisEnd: new Date(window.analysisEndMs).toISOString(),
    windowStart: new Date(window.windowStartMs).toISOString(),
    indexSource: input.indexSource,
    proxy: input.proxy,
    symbol: input.symbol,
    sourceId: input.sourceId,
    points: Object.freeze(points),
    extremes,
    coverage
  })
}
