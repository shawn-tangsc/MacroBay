import { ATR, BollingerBands, EMA, KDJ, MACD, RSI, SMA } from 'lightweight-charts-indicators'

import type { KlineBarValues, KlineIndicatorId, KlineIndicatorState } from './klineModel'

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
  state: KlineIndicatorState
): Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> {
  if (bars.length === 0) return {}
  const source = barsOf(bars)
  const result: Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> = {}

  if (state.MA) {
    const fast = SMA.calculate(source, { len: 5 })
    const slow = SMA.calculate(source, { len: 10 })
    result.MA = {
      id: 'MA', lines: [
        line('ma5', 'lineMa', 1, fast.plots.plot0, { period: 5 }),
        line('ma10', 'lineMa', 2, slow.plots.plot0, { period: 10 })
      ]
    }
  }

  if (state.EMA) {
    const fast = EMA.calculate(source, { length: 12 })
    const slow = EMA.calculate(source, { length: 26 })
    result.EMA = {
      id: 'EMA', lines: [
        line('ema12', 'lineEma', 3, fast.plots.plot0, { period: 12 }),
        line('ema26', 'lineEma', 4, slow.plots.plot0, { period: 26 })
      ]
    }
  }

  if (state.BOLL) {
    const boll = BollingerBands.calculate(source, { length: 20, mult: 2 })
    result.BOLL = {
      id: 'BOLL', lines: [
        line('boll-mid', 'lineBoll', 5, boll.plots.plot0, { period: 20 }),
        line('boll-up', 'lineUpper', 6, boll.plots.plot1),
        line('boll-low', 'lineLower', 6, boll.plots.plot2)
      ]
    }
  }

  if (state.MACD) {
    const macd = MACD.calculate(source, { fastLength: 12, slowLength: 26, signalLength: 9 })
    result.MACD = {
      id: 'MACD', lines: [
        line('macd-hist', 'lineMacd', 1, macd.plots.plot0, undefined, 'histogram'),
        line('macd-dif', 'lineDif', 1, macd.plots.plot1),
        line('macd-dea', 'lineDea', 2, macd.plots.plot2)
      ]
    }
  }

  if (state.RSI) {
    const rsi = RSI.calculate(source, { length: 14 })
    result.RSI = {
      id: 'RSI', lines: [line('rsi14', 'lineRsi', 3, rsi.plots.plot0, { period: 14 })]
    }
  }

  if (state.KDJ) {
    const kdj = KDJ.calculate(source, { period: 9, signal: 3 })
    result.KDJ = {
      id: 'KDJ', lines: [
        line('kdj-k', 'lineK', 1, kdj.plots.plot0),
        line('kdj-d', 'lineD', 2, kdj.plots.plot1),
        line('kdj-j', 'lineJ', 3, kdj.plots.plot2)
      ]
    }
  }

  if (state.ATR) {
    const atr = ATR.calculate(source, { length: 14 })
    result.ATR = {
      id: 'ATR', lines: [line('atr14', 'lineAtr', 4, atr.plots.plot0, { period: 14 })]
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
