import { ATR, BollingerBands, EMA, KDJ, MACD, RSI, SMA } from 'lightweight-charts-indicators'

import type { KlineBarValues, KlineIndicatorId, KlineIndicatorState } from './klineModel'
import {
  KLINE_FAVORITE_INPUT_DEFAULTS,
  positiveFactor,
  positivePeriod,
  type KlineFavoriteInputs
} from './klineIndicatorSettings'

/**
 * 指标计算（不自研公式）：统一用 lightweight-charts-indicators（MIT，轻量图表的第三方指标库）。
 * 只返回画图所需的「时间 → 数值」序列，不落库、不进 AI；指标 as-of 只由已收盘 K 线算。
 */
export type KlineIndicatorPoint = Readonly<{ time: number; value: number | null }>

export type KlineIndicatorLine = Readonly<{
  key: string
  labelKey: string
  labelParams?: Readonly<Record<string, string | number>>
  colorIndex: number
  kind: 'line' | 'histogram'
  points: readonly KlineIndicatorPoint[]
}>

export type KlineIndicatorComputation = Readonly<{
  id: KlineIndicatorId
  lines: readonly KlineIndicatorLine[]
}>

type LibraryBar = { time: number; open: number; high: number; low: number; close: number; volume?: number }
type LibraryPoint = { time: number; value: number | null | undefined }

const barsOf = (bars: readonly KlineBarValues[]): LibraryBar[] =>
  [...bars].sort((left, right) => left.openMs - right.openMs).map(bar => ({
    time: Math.floor(bar.openMs / 1000),
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume
  }))

const pointsOf = (raw: readonly LibraryPoint[] | undefined): KlineIndicatorPoint[] =>
  (raw ?? []).map(point => ({
    time: point.time,
    value: typeof point.value === 'number' && Number.isFinite(point.value) ? point.value : null
  }))

const line = (
  key: string,
  labelKey: string,
  colorIndex: number,
  raw: readonly LibraryPoint[] | undefined,
  labelParams?: Readonly<Record<string, string | number>>,
  kind: 'line' | 'histogram' = 'line'
): KlineIndicatorLine => ({
  key,
  labelKey,
  ...(labelParams === undefined ? {} : { labelParams }),
  colorIndex,
  kind,
  points: pointsOf(raw)
})

export function computeKlineIndicators(
  bars: readonly KlineBarValues[],
  state: KlineIndicatorState,
  inputs: KlineFavoriteInputs = KLINE_FAVORITE_INPUT_DEFAULTS
): Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> {
  if (bars.length === 0) return {}
  const source = barsOf(bars)
  const result: Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> = {}

  if (state.MA) {
    const fastPeriod = positivePeriod(inputs.MA.fast, 5)
    const slowPeriod = positivePeriod(inputs.MA.slow, 10)
    const fast = SMA.calculate(source, { len: fastPeriod })
    const slow = SMA.calculate(source, { len: slowPeriod })
    result.MA = {
      id: 'MA', lines: [
        line(`ma${fastPeriod}`, 'lineMa', 1, fast.plots.plot0, { period: fastPeriod }),
        line(`ma${slowPeriod}`, 'lineMa', 2, slow.plots.plot0, { period: slowPeriod })
      ]
    }
  }

  if (state.EMA) {
    const fastPeriod = positivePeriod(inputs.EMA.fast, 12)
    const slowPeriod = positivePeriod(inputs.EMA.slow, 26)
    const fast = EMA.calculate(source, { length: fastPeriod })
    const slow = EMA.calculate(source, { length: slowPeriod })
    result.EMA = {
      id: 'EMA', lines: [
        line(`ema${fastPeriod}`, 'lineEma', 3, fast.plots.plot0, { period: fastPeriod }),
        line(`ema${slowPeriod}`, 'lineEma', 4, slow.plots.plot0, { period: slowPeriod })
      ]
    }
  }

  if (state.BOLL) {
    const period = positivePeriod(inputs.BOLL.period, 20)
    const mult = positiveFactor(inputs.BOLL.mult, 2)
    const boll = BollingerBands.calculate(source, { length: period, mult })
    result.BOLL = {
      id: 'BOLL', lines: [
        line('boll-mid', 'lineBoll', 5, boll.plots.plot0, { period }),
        line('boll-up', 'lineUpper', 6, boll.plots.plot1),
        line('boll-low', 'lineLower', 6, boll.plots.plot2)
      ]
    }
  }

  if (state.MACD) {
    const fast = positivePeriod(inputs.MACD.fast, 12)
    const slow = positivePeriod(inputs.MACD.slow, 26)
    const signal = positivePeriod(inputs.MACD.signal, 9)
    const macd = MACD.calculate(source, { fastLength: fast, slowLength: slow, signalLength: signal })
    result.MACD = {
      id: 'MACD', lines: [
        line('macd-hist', 'lineMacd', 1, macd.plots.plot0, undefined, 'histogram'),
        line('macd-dif', 'lineDif', 1, macd.plots.plot1),
        line('macd-dea', 'lineDea', 2, macd.plots.plot2)
      ]
    }
  }

  if (state.RSI) {
    const period = positivePeriod(inputs.RSI.period, 14)
    const rsi = RSI.calculate(source, { length: period })
    result.RSI = {
      id: 'RSI', lines: [line(`rsi${period}`, 'lineRsi', 3, rsi.plots.plot0, { period })]
    }
  }

  if (state.KDJ) {
    const period = positivePeriod(inputs.KDJ.period, 9)
    const signal = positivePeriod(inputs.KDJ.signal, 3)
    const kdj = KDJ.calculate(source, { period, signal })
    result.KDJ = {
      id: 'KDJ', lines: [
        line('kdj-k', 'lineK', 1, kdj.plots.plot0),
        line('kdj-d', 'lineD', 2, kdj.plots.plot1),
        line('kdj-j', 'lineJ', 3, kdj.plots.plot2)
      ]
    }
  }

  if (state.ATR) {
    const period = positivePeriod(inputs.ATR.period, 14)
    const atr = ATR.calculate(source, { length: period })
    result.ATR = {
      id: 'ATR', lines: [line(`atr${period}`, 'lineAtr', 4, atr.plots.plot0, { period })]
    }
  }

  return result
}

/** 指标最新可见值（给卡片头的图例用）；没有有效值返回 null。 */
export function lastIndicatorValue(line: KlineIndicatorLine): number | null {
  for (let index = line.points.length - 1; index >= 0; index -= 1) {
    const value = line.points[index]?.value
    if (value !== null && value !== undefined) return value
  }
  return null
}
