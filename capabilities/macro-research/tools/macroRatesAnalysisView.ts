/**
 * 宏观利率工具（模型侧）的紧凑分析视图：关键期限现值 + 上一交易日 + 1 日变动（bp，与面板同口径）
 * + 一年历史参照（区间 / 当前值分位 / 单日变动分位）。
 *
 * 面板仍读 `MacroRatesSnapshot` 的 260 点原窗口画图；这里只给模型模型判断需要的那几格，
 * 不把整份窗口交给模型上下文。历史样本不足 60 个交易日不出统计并写具名缺口。
 */
import { macroRatesSnapshotPublicPolicy } from '../contracts/macroRatesSnapshotContracts'
import type { MacroRatesReading, MacroRatesSpread, MacroRatesSpreadKey } from '../contracts/macroRatesSnapshotContracts'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'

export const MACRO_RATES_HISTORY_POLICY = Object.freeze({
  /** 一年约 252 个交易日。 */
  windowTradingDays: 252,
  /** 样本下限：少于 60 个交易日不出一年的区间与分位。 */
  minimumSampleSize: 60
})

export type MacroRatesHistoryAvailable = Readonly<{
  state: 'available'
  windowTradingDays: 252
  sampleSize: number
  range: Readonly<{ min: number; max: number }>
  currentPercentile: number
  change1d: Readonly<{ min: number; max: number; percentile: number; sampleSize: number }>
}>

export type MacroRatesHistoryGap = Readonly<{
  state: 'unavailable'
  reason: 'history-sample-insufficient'
  sampleSize: number
  requiredSampleSize: 60
}>

export type MacroRatesHistory = MacroRatesHistoryAvailable | MacroRatesHistoryGap

export type MacroRatesRowId = '3m' | '2y' | '5y' | '10y' | '30y' | '10y2y' | '10y3m' | 'real' | 'breakeven'

export type MacroRatesAnalysisRow = Readonly<{
  rowId: MacroRatesRowId
  kind: 'yield' | 'spread' | 'decomposition'
  unit: 'percent' | 'bp'
  seriesId?: string
  metricKey?: string
  key?: string
  actual: number
  previous?: number
  /** 与面板同口径的 1 日变动（bp）；缺上一交易日或窗口不足时为 null，不补 0。 */
  change1d: number | null
  period: string
  history: MacroRatesHistory
}>

export type MacroRatesAnalysisView =
  | Readonly<{
      state: 'available' | 'empty'
      asOf: string
      rows: readonly MacroRatesAnalysisRow[]
      caveats: readonly string[]
    }>
  | Readonly<{ state: 'unavailable' }>

const TENOR_ROWS: readonly Readonly<{ rowId: MacroRatesRowId; seriesId: string }>[] = Object.freeze([
  { rowId: '3m', seriesId: macroRatesSnapshotPublicPolicy.series.us3m },
  { rowId: '2y', seriesId: macroRatesSnapshotPublicPolicy.series.us2y },
  { rowId: '5y', seriesId: macroRatesSnapshotPublicPolicy.series.us5y },
  { rowId: '10y', seriesId: macroRatesSnapshotPublicPolicy.series.us10y },
  { rowId: '30y', seriesId: macroRatesSnapshotPublicPolicy.series.us30y }
])

const SPREAD_ROWS: readonly Readonly<{ rowId: MacroRatesRowId; key: MacroRatesSpreadKey }>[] = Object.freeze([
  { rowId: '10y2y', key: 'us10y-minus-us2y' },
  { rowId: '10y3m', key: 'us10y-minus-us3m' }
])

const DECOMPOSITION_ROWS: readonly Readonly<{ rowId: MacroRatesRowId; seriesId: string }>[] = Object.freeze([
  { rowId: 'real', seriesId: macroRatesSnapshotPublicPolicy.series.real10y },
  { rowId: 'breakeven', seriesId: macroRatesSnapshotPublicPolicy.series.breakeven10y }
])

function round(value: number, digits: number): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

/** 与面板 `changeSet` 同口径：`Math.round((last - previous) * 100)`，单位 bp。 */
function oneDayChangeBp(last: number, previous: number | undefined): number | null {
  if (previous === undefined) return null
  return Math.round((last - previous) * 100)
}

/** 经验分布分位（0–100，一位小数）：样本中 ≤ 当前值的占比。 */
export function percentileRankOf(sample: readonly number[], value: number): number {
  if (sample.length === 0) return Number.NaN
  const belowOrEqual = sample.filter((item) => item <= value).length
  return round((belowOrEqual / sample.length) * 100, 1)
}

/**
 * 历史参照：最近 252 个交易日（含当前）的区间与两个分位。
 * 输入是原生单位（收益率 / 价差的百分点）；单日变动一律换算成 bp，与面板同口径。
 */
function historyOf(values: readonly number[], last: number, change1d: number | null, scale: number): MacroRatesHistory {
  const sample = values.slice(-MACRO_RATES_HISTORY_POLICY.windowTradingDays)
  if (sample.length < MACRO_RATES_HISTORY_POLICY.minimumSampleSize) {
    return Object.freeze({
      state: 'unavailable',
      reason: 'history-sample-insufficient',
      sampleSize: sample.length,
      requiredSampleSize: MACRO_RATES_HISTORY_POLICY.minimumSampleSize
    })
  }
  const min = Math.min(...sample)
  const max = Math.max(...sample)
  const changes: number[] = []
  for (let index = 1; index < sample.length; index += 1) {
    const delta = Math.round((sample[index]! - sample[index - 1]!) * 100)
    if (Number.isFinite(delta)) changes.push(delta)
  }
  const changeMin = changes.length === 0 ? Number.NaN : Math.min(...changes)
  const changeMax = changes.length === 0 ? Number.NaN : Math.max(...changes)
  return Object.freeze({
    state: 'available',
    windowTradingDays: MACRO_RATES_HISTORY_POLICY.windowTradingDays,
    sampleSize: sample.length,
    range: Object.freeze({ min: round(min * scale, 4), max: round(max * scale, 4) }),
    currentPercentile: percentileRankOf(sample, last),
    change1d: Object.freeze({
      min: changeMin,
      max: changeMax,
      percentile: change1d === null || changes.length === 0 ? Number.NaN : percentileRankOf(changes, change1d),
      sampleSize: changes.length
    })
  })
}

function rowFromReading(rowId: MacroRatesRowId, reading: MacroRatesReading): MacroRatesAnalysisRow {
  const values = reading.window.map((point) => point.value)
  const last = values[values.length - 1] ?? reading.actual
  const previous = reading.previous ?? (values.length > 1 ? values[values.length - 2] : undefined)
  const change1d = oneDayChangeBp(last, previous)
  return Object.freeze({
    rowId,
    kind: 'yield',
    unit: 'percent',
    seriesId: reading.seriesId,
    metricKey: reading.metricKey,
    actual: reading.actual,
    ...(reading.previous === undefined ? {} : { previous: reading.previous }),
    change1d,
    period: reading.period,
    history: historyOf(values, last, change1d, 1)
  })
}

function rowFromSpread(rowId: MacroRatesRowId, spread: MacroRatesSpread): MacroRatesAnalysisRow {
  const values = spread.window.map((point) => point.value)
  const last = values[values.length - 1] ?? spread.actual
  const previous = spread.previous ?? (values.length > 1 ? values[values.length - 2] : undefined)
  const change1d = oneDayChangeBp(last, previous)
  return Object.freeze({
    rowId,
    kind: 'spread',
    unit: 'bp',
    key: spread.key,
    // 价差与面板同口径展示为 bp（整数）；历史区间也用 bp，分位不受缩放影响。
    actual: Math.round(spread.actual * 100),
    ...(previous === undefined ? {} : { previous: Math.round(previous * 100) }),
    change1d,
    period: spread.period,
    history: historyOf(values, last, change1d, 100)
  })
}

export function macroRatesAnalysisViewOf(snapshot: MacroRatesSnapshot): MacroRatesAnalysisView {
  if (snapshot.state === 'unavailable') return Object.freeze({ state: 'unavailable' })
  const readings = new Map(snapshot.readings.map((reading) => [reading.seriesId, reading] as const))
  const spreads = new Map(snapshot.spreads.map((spread) => [spread.key, spread] as const))
  const rows: MacroRatesAnalysisRow[] = []
  for (const tenor of TENOR_ROWS) {
    const reading = readings.get(tenor.seriesId)
    if (reading !== undefined) rows.push(rowFromReading(tenor.rowId, reading))
  }
  for (const spread of SPREAD_ROWS) {
    const value = spreads.get(spread.key)
    if (value !== undefined) rows.push(rowFromSpread(spread.rowId, value))
  }
  for (const decomposition of DECOMPOSITION_ROWS) {
    const reading = readings.get(decomposition.seriesId)
    if (reading === undefined) continue
    const row = rowFromReading(decomposition.rowId, reading)
    rows.push(Object.freeze({ ...row, kind: 'decomposition' as const }))
  }
  return Object.freeze({
    state: rows.length === 0 ? 'empty' : 'available',
    asOf: snapshot.asOf,
    rows: Object.freeze(rows),
    caveats: snapshot.caveats
  })
}
