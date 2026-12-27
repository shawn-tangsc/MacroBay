import type { CryptoSpotPriceBasis } from '@capabilities/shared-contracts'

import { closeAtUtcDay, type CrossAssetStoredSymbol } from '../cross-asset/closesAtUtcDay'
import {
  computeUtcDayCloseSigma, utcDayCloseSigmaWindow,
  type SigmaDayClose
} from '../cross-asset/utcDayCloseSigma'
import {
  PRICE_SERIES_WINDOW_POLICY,
  type CryptoSpotSeriesBar,
  type PriceBasisInstrument,
  type PriceBasisRange,
  type PriceBasisVolumeSummary,
  type PriceSeriesCoverage, type PriceSeriesPoint, type PriceSeriesReading,
  type PriceWindowExtremes, type UtcDayCloseSigmaReading
} from '../contracts/priceBasisSeriesContracts'

/**
 * 价格基序列 / 24h·7d 高低 / UTC 日线 → σ 的纯计算（酉鸡新档，2026-12-26）。
 *
 * 只消费 market-watch 从现货 K 线读回的原生 bar（`close` / `high` / `low` / `volume`），
 * 不自己造价、不补点、不补 0；窗口与锚点口径照跨资产快照（`windowStart` 那根收盘是零点）。
 */
export type PriceSeriesWindow = Readonly<{
  analysisEndMs: number
  windowStartMs: number
  intervalMs: number
  points: number
}>

/** 品种 → 币安现货交易对（缺省现货基的唯一映射处）。 */
export function spotSymbolOf(instrument: PriceBasisInstrument): 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT' {
  if (instrument === 'btc') return 'BTCUSDT'
  if (instrument === 'eth') return 'ETHUSDT'
  return 'SOLUSDT'
}

export function priceSeriesWindow(range: PriceBasisRange, asOfMs: number): PriceSeriesWindow {
  const policy = PRICE_SERIES_WINDOW_POLICY[range]
  const analysisEndMs = Math.floor(asOfMs / policy.intervalMs) * policy.intervalMs
  return Object.freeze({
    analysisEndMs,
    windowStartMs: analysisEndMs - (policy.points - 1) * policy.intervalMs,
    intervalMs: policy.intervalMs,
    points: policy.points
  })
}

export function buildPriceSeriesReading(input: Readonly<{
  instrument: PriceBasisInstrument
  priceBasis: CryptoSpotPriceBasis
  range: PriceBasisRange
  asOf: string
  asOfMs: number
  bars: readonly CryptoSpotSeriesBar[]
}>): PriceSeriesReading {
  const window = priceSeriesWindow(input.range, input.asOfMs)
  const byClose = new Map<number, CryptoSpotSeriesBar>()
  for (const bar of input.bars) {
    if (bar.closeMs < window.windowStartMs || bar.closeMs > window.analysisEndMs) continue
    if (bar.closeMs % window.intervalMs !== 0) continue
    // 同一收线时刻只留第一根；同一时刻的多份数据不是两个点。
    if (!byClose.has(bar.closeMs)) byClose.set(bar.closeMs, bar)
  }
  const ordered = [...byClose.values()].sort((left, right) => left.closeMs - right.closeMs)
  const points: PriceSeriesPoint[] = ordered.map(bar => Object.freeze({
    at: new Date(bar.closeMs).toISOString(),
    close: bar.close,
    high: bar.high,
    low: bar.low,
    volume: Number.isFinite(bar.volume) ? bar.volume : null
  }))
  const anchorBar = byClose.get(window.windowStartMs)
  let extremes: PriceWindowExtremes | null = null
  if (anchorBar !== undefined && ordered.length > 0) {
    let high = -Infinity
    let low = Infinity
    let highAt = 0
    let lowAt = 0
    for (const bar of ordered) {
      if (bar.high > high) { high = bar.high; highAt = bar.closeMs }
      if (bar.low < low) { low = bar.low; lowAt = bar.closeMs }
    }
    extremes = Object.freeze({
      high,
      low,
      anchor: anchorBar.close,
      highAt: new Date(highAt).toISOString(),
      lowAt: new Date(lowAt).toISOString()
    })
  }
  const count = ordered.length
  const coverage: PriceSeriesCoverage = Object.freeze({
    count,
    expectedCount: window.points,
    complete: count === window.points
  })
  return Object.freeze({
    ok: true,
    instrument: input.instrument,
    priceBasis: input.priceBasis,
    range: input.range,
    asOf: input.asOf,
    analysisEnd: new Date(window.analysisEndMs).toISOString(),
    windowStart: new Date(window.windowStartMs).toISOString(),
    points: Object.freeze(points),
    extremes,
    coverage
  })
}

/**
 * 21 个 UTC 自然日的收盘：逐日走 `closeAtUtcDay`（日界与「最后一根收线不晚于次日零点」的折叠
 * 规则只在那里实现一次），这里只喂它小时线并如实标 `resolution: '1h'`。
 */
export function utcDayClosesFromHourlyBars(input: Readonly<{
  bars: readonly CryptoSpotSeriesBar[]
  asOfMs: number
  symbol: 'BTCUSDT' | 'ETHUSDT' | 'SOLUSDT'
  days: readonly string[]
}>): ReadonlyMap<string, SigmaDayClose> {
  const deps = {
    queryAt: (query: Readonly<{ fromMs: number; toMs: number }>) => input.bars
      .filter(bar => bar.openMs >= query.fromMs && bar.openMs < query.toMs && bar.closeMs <= input.asOfMs)
      .map(bar => ({ barOpenMs: bar.openMs, barEndMs: bar.closeMs, close: String(bar.close) }))
  }
  const closes = new Map<string, SigmaDayClose>()
  for (const day of input.days) {
    const close = closeAtUtcDay(deps, {
      // closeAtUtcDay 只把 symbol 原样转给 deps.queryAt；这里的 queryAt 按传入 bars 过滤、不看 symbol，
      // SOLUSDT 不需要进入跨资产存储的品种闭集。
      symbol: input.symbol as CrossAssetStoredSymbol, day, asOfMs: input.asOfMs, resolution: '1h'
    })
    if (close !== undefined) closes.set(day, { day, value: close.value, resolution: close.resolution })
  }
  return closes
}

/** 21 根 UTC 日收盘 → σ（计算本体在 `computeUtcDayCloseSigma`，此处只做从小时线到日收盘这一步）。 */
export function sigma20dFromHourlyBars(input: Readonly<{
  instrument: PriceBasisInstrument
  bars: readonly CryptoSpotSeriesBar[]
  asOfMs: number
}>): UtcDayCloseSigmaReading {
  const window = utcDayCloseSigmaWindow(input.asOfMs)
  const closes = utcDayClosesFromHourlyBars({
    bars: input.bars,
    asOfMs: input.asOfMs,
    symbol: spotSymbolOf(input.instrument),
    days: window.days
  })
  return computeUtcDayCloseSigma({ asOfMs: input.asOfMs, closes })
}

/** 窗口内基础币成交量合计；一个 volume 都没有就返回 null（不把缺写成 0）。 */
export function volumeSummaryOf(reading: PriceSeriesReading): PriceBasisVolumeSummary | null {
  if (!reading.ok || reading.points.length === 0) return null
  const withVolume = reading.points.filter(point => point.volume !== null)
  if (withVolume.length === 0) return null
  const base = withVolume.reduce((sum, point) => sum + (point.volume ?? 0), 0)
  return Object.freeze({
    base,
    observedAt: reading.points.at(-1)!.at,
    complete: reading.coverage.complete && withVolume.length === reading.points.length
  })
}
