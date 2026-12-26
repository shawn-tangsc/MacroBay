import type { ChartContext, IndicatorRegistryEntry } from 'lightweight-charts-indicators'

import type { MarketKlineInterval, MarketKlineSymbol } from '../../kline/klineContracts'
import type { KlineBarValues } from './klineModel'
import {
  KLINE_LIBRARY_INDICATORS,
  type KlineLibraryIndicatorEntry
} from './klineLibraryIndicatorCatalog'
import { KLINE_LIBRARY_CALCULATORS } from './klineLibraryIndicators.generated'
import { effectiveLibraryInputs } from './klineIndicatorSettings'

/** 指标库可用的 160 个指标（115 个内置 + 45 个 K 线形态）：不含社区移植与 3 个需其它品种数据的标准指标。 */
export const KLINE_LIBRARY_INDICATOR_COUNT = KLINE_LIBRARY_INDICATORS.length

const ENTRY_BY_ID = new Map<string, KlineLibraryIndicatorEntry>(
  KLINE_LIBRARY_INDICATORS.map(entry => [entry.id, entry])
)

export function libraryIndicatorEntry(id: string): KlineLibraryIndicatorEntry | undefined {
  return ENTRY_BY_ID.get(id)
}

type LibraryBar = Readonly<{
  time: number
  open: number
  high: number
  low: number
  close: number
  volume: number
}>

export type KlineLibraryComputation = Readonly<{
  id: string
  entry: KlineLibraryIndicatorEntry
  bars: readonly LibraryBar[]
  /** 本次计算实际用的参数（库默认值 + 用户覆盖）。 */
  inputs: Readonly<Record<string, unknown>>
  /** 用户给库指标各 plot 选的颜色；渲染时交给 IndicatorRenderer 的 plots 覆盖项。 */
  plotOverrides: Readonly<Record<string, Readonly<{ color: string }>>>
  /** 计算成功时是库的原始结果（plots / fills / markers / drawings 原样交给库的渲染器）。 */
  result?: ReturnType<IndicatorRegistryEntry['calculate']>
  /** 计算失败时是库/指标给出的原始原因（第三方的英文错误，作为数据展示，不翻译也不改写）。 */
  failure?: string
}>

const TIMEFRAME_OF: Readonly<Record<MarketKlineInterval, string>> = Object.freeze({
  '1m': '1',
  '5m': '5',
  '15m': '15',
  '1h': '60',
  '4h': '240',
  '1d': '1D'
})

export function klineChartContextOf(
  bars: readonly KlineBarValues[],
  symbol: MarketKlineSymbol,
  interval: MarketKlineInterval
): ChartContext {
  const last = bars[bars.length - 1]
  const base = symbol.endsWith('USDT') ? symbol.slice(0, -4) : symbol
  return {
    timeframe: TIMEFRAME_OF[interval],
    timezone: 'UTC',
    session: '24x7',
    tickerid: `BINANCE:${symbol}.P`,
    mintick: 0.01,
    symbolType: 'crypto',
    currency: 'USDT',
    basecurrency: base,
    root: base,
    lastBarConfirmed: true,
    ...(last === undefined ? {} : { now: last.closeMs })
  }
}

const libraryBarsOf = (bars: readonly KlineBarValues[]): LibraryBar[] =>
  [...bars]
    .sort((left, right) => left.openMs - right.openMs)
    .map(bar => ({
      time: Math.floor(bar.openMs / 1000),
      open: bar.open,
      high: bar.high,
      low: bar.low,
      close: bar.close,
      volume: bar.volume
    }))

function failureMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

/**
 * 按所选 id 计算库指标（只算已收盘 bars，结果不进库、不进 AI）。
 * 单个指标算不出来（需要别的品种/数据不够等）只影响它自己，不拖垮图与其它指标。
 */
export function computeLibraryIndicators(
  bars: readonly KlineBarValues[],
  ids: readonly string[],
  symbol: MarketKlineSymbol,
  interval: MarketKlineInterval,
  overrides: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {},
  plotColors: Readonly<Record<string, Readonly<Record<string, string>>>> = {}
): readonly KlineLibraryComputation[] {
  if (ids.length === 0 || bars.length === 0) return []
  const sourceBars = libraryBarsOf(bars)
  const chart = klineChartContextOf(bars, symbol, interval)
  const computations: KlineLibraryComputation[] = []
  for (const id of ids) {
    const entry = ENTRY_BY_ID.get(id)
    const calculate: IndicatorRegistryEntry['calculate'] | undefined = KLINE_LIBRARY_CALCULATORS[id]
    if (entry === undefined || calculate === undefined) continue
    const inputs = effectiveLibraryInputs(entry.defaultInputs, overrides[id])
    const plotOverrides = Object.fromEntries(
      Object.entries(plotColors[id] ?? {}).filter(([, color]) => typeof color === 'string' && color !== '')
        .map(([plotId, color]) => [plotId, { color }])
    )
    try {
      const result = calculate(sourceBars as never, inputs, chart)
      computations.push({ id, entry, bars: sourceBars, inputs, plotOverrides, result })
    } catch (error) {
      computations.push({ id, entry, bars: sourceBars, inputs, plotOverrides, failure: failureMessage(error) })
    }
  }
  return computations
}
