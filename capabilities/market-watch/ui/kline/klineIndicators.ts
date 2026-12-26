import { ATR, BollingerBands, EMA, KDJ, MACD, RSI, SMA } from 'lightweight-charts-indicators'

import type { KlineBarValues, KlineIndicatorId, KlineIndicatorState } from './klineModel'
import {
  KLINE_FAVORITE_CONFIG_DEFAULTS,
  KLINE_FAVORITE_LINE_DEFAULT_COLORS,
  positiveFactor,
  positivePeriod,
  type KlineFavoriteConfigs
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
  /** 用户给这条线选的颜色；没有就用 colorIndex 对应的主题调色板。 */
  color?: string
  /** 面积带颜色（目前用于 BOLL 上轨到下轨之间的填充）；没有就用线色。 */
  bandFillColor?: string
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
  kind: 'line' | 'histogram' = 'line',
  color?: string
): KlineIndicatorLine => ({
  key,
  labelKey,
  ...(labelParams === undefined ? {} : { labelParams }),
  colorIndex,
  kind,
  ...(color === undefined || color === '' ? {} : { color }),
  points: pointsOf(raw)
})

const colorIndexOf = (id: KlineIndicatorId, index: number): number =>
  KLINE_FAVORITE_LINE_DEFAULT_COLORS[id]?.[index] ?? (index % 6) + 1

export function computeKlineIndicators(
  bars: readonly KlineBarValues[],
  state: KlineIndicatorState,
  configs: KlineFavoriteConfigs = KLINE_FAVORITE_CONFIG_DEFAULTS
): Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> {
  if (bars.length === 0) return {}
  const source = barsOf(bars)
  const result: Partial<Record<KlineIndicatorId, KlineIndicatorComputation>> = {}

  if (state.MA) {
    const config = configs.MA
    if (config.kind === 'lines') {
      const src = config.source ?? 'close'
      result.MA = {
        id: 'MA',
        lines: config.lines.map((item, index) => {
          const period = positivePeriod(item.period, 5)
          const computed = SMA.calculate(source, { len: period, src })
          return line(
            `ma-${index}-${period}`, 'lineMa', colorIndexOf('MA', index),
            computed.plots.plot0, { period }, 'line', item.color
          )
        })
      }
    }
  }

  if (state.EMA) {
    const config = configs.EMA
    if (config.kind === 'lines') {
      const src = config.source ?? 'close'
      result.EMA = {
        id: 'EMA',
        lines: config.lines.map((item, index) => {
          const period = positivePeriod(item.period, 12)
          const computed = EMA.calculate(source, { length: period, src })
          return line(
            `ema-${index}-${period}`, 'lineEma', colorIndexOf('EMA', index),
            computed.plots.plot0, { period }, 'line', item.color
          )
        })
      }
    }
  }

  if (state.BOLL) {
    const config = configs.BOLL
    if (config.kind === 'boll') {
      const period = positivePeriod(config.period, 20)
      const mult = positiveFactor(config.mult, 2)
      const boll = BollingerBands.calculate(source, { length: period, mult, src: config.source ?? 'close' })
      const upperLine = line('boll-up', 'lineUpper', 6, boll.plots.plot1, undefined, 'line', config.colors.upper)
      result.BOLL = {
        id: 'BOLL', lines: [
          line('boll-mid', 'lineBoll', 5, boll.plots.plot0, { period }, 'line', config.colors.mid),
          config.colors.fill === undefined || config.colors.fill === ''
            ? upperLine
            : { ...upperLine, bandFillColor: config.colors.fill },
          line('boll-low', 'lineLower', 6, boll.plots.plot2, undefined, 'line', config.colors.lower)
        ]
      }
    }
  }

  if (state.MACD) {
    const config = configs.MACD
    if (config.kind === 'macd') {
      const fast = positivePeriod(config.fast, 12)
      const slow = positivePeriod(config.slow, 26)
      const signal = positivePeriod(config.signal, 9)
      const macd = MACD.calculate(source, {
        fastLength: fast, slowLength: slow, signalLength: signal, src: config.source ?? 'close'
      })
      result.MACD = {
        id: 'MACD', lines: [
          line('macd-hist', 'lineMacd', 1, macd.plots.plot0, undefined, 'histogram', config.colors.hist),
          line('macd-dif', 'lineDif', 1, macd.plots.plot1, undefined, 'line', config.colors.dif),
          line('macd-dea', 'lineDea', 2, macd.plots.plot2, undefined, 'line', config.colors.dea)
        ]
      }
    }
  }

  if (state.RSI) {
    const config = configs.RSI
    if (config.kind === 'lines') {
      const src = config.source ?? 'close'
      result.RSI = {
        id: 'RSI',
        lines: config.lines.map((item, index) => {
          const period = positivePeriod(item.period, 14)
          const computed = RSI.calculate(source, { length: period, src })
          return line(
            `rsi-${index}-${period}`, 'lineRsi', colorIndexOf('RSI', index),
            computed.plots.plot0, { period }, 'line', item.color
          )
        })
      }
    }
  }

  if (state.KDJ) {
    const config = configs.KDJ
    if (config.kind === 'kdj') {
      const period = positivePeriod(config.period, 9)
      const signal = positivePeriod(config.signal, 3)
      const kdj = KDJ.calculate(source, { period, signal })
      result.KDJ = {
        id: 'KDJ', lines: [
          line('kdj-k', 'lineK', 1, kdj.plots.plot0, undefined, 'line', config.colors.k),
          line('kdj-d', 'lineD', 2, kdj.plots.plot1, undefined, 'line', config.colors.d),
          line('kdj-j', 'lineJ', 3, kdj.plots.plot2, undefined, 'line', config.colors.j)
        ]
      }
    }
  }

  if (state.ATR) {
    const config = configs.ATR
    if (config.kind === 'lines') {
      result.ATR = {
        id: 'ATR',
        lines: config.lines.map((item, index) => {
          const period = positivePeriod(item.period, 14)
          const computed = ATR.calculate(source, { length: period })
          return line(
            `atr-${index}-${period}`, 'lineAtr', colorIndexOf('ATR', index),
            computed.plots.plot0, { period }, 'line', item.color
          )
        })
      }
    }
  }

  if (state.MAVOL) {
    const config = configs.MAVOL
    if (config.kind === 'lines') {
      result.MAVOL = {
        id: 'MAVOL',
        lines: config.lines.map((item, index) => {
          const period = positivePeriod(item.period, 5)
          const computed = SMA.calculate(source, { len: period, src: 'volume' })
          return line(
            `mavol-${index}-${period}`, 'lineMavol', colorIndexOf('MAVOL', index),
            computed.plots.plot0, { period }, 'line', item.color
          )
        })
      }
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

/** 某一时刻的指标值（十字线读数）；没有该点返回 null。 */
export function indicatorValueAt(line: KlineIndicatorLine, time: number): number | null {
  const point = line.points.find(item => item.time === time)
  return point?.value === null || point?.value === undefined ? null : point.value
}
