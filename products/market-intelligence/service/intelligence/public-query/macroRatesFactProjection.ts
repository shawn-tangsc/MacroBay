import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  type AgentFact
} from '../../../contracts/marketAnalysisContracts'
import {
  macroRatesSnapshotPublicPolicy,
  type MacroRatesReading,
  type MacroRatesSpread
} from '../../../contracts/macro/macroRatesSnapshotContracts'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import {
  mergeDomainObservation,
  observation,
  type MarketAnalysisDomainObservation
} from './domainObservationMerge'
import { fact } from './marketAnalysisContextProjection'

export const MACRO_RATES_FACT_METRICS = Object.freeze({
  us10y: 'us-10y-yield',
  realRate: 'us-10y-real-yield',
  us2y: 'us-2y-yield',
  breakevenInflation: 'us-10y-breakeven-inflation',
  /**
   * The daily panel's own extra: the 10-year minus the 2-year, in basis points. It is computed here
   * because both legs are FRED's own levels for the *same* trading day, and the panel already reads
   * the same difference; when the two legs disagree about the day it is not stated at all.
   */
  termSpread10y2y: 'us-10y-2y-term-spread'
} as const)

/** Every fact from this source is an official trading-day close, and says so. */
export const MACRO_RATES_READ_CAVEAT = macroRatesSnapshotPublicPolicy.caveats.officialDailyClose

/** The two legs the term spread needs, and the day they must agree on. */
const TERM_SPREAD_LEGS = Object.freeze({
  long: macroRatesSnapshotPublicPolicy.series.us10y,
  short: macroRatesSnapshotPublicPolicy.series.us2y
})

/** 契约里那一对腿的价差键。从策略表取，不在这里另写一次字符串。 */
const TERM_SPREAD_KEY = macroRatesSnapshotPublicPolicy.spreads
  .find(spread => spread.long === TERM_SPREAD_LEGS.long && spread.short === TERM_SPREAD_LEGS.short)!.key

type Projection = Readonly<{
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
}>

/**
 * Projects FRED's daily rate readings into analysis facts.
 *
 * A reading is a *trading-day close*, not an instant: the observation date travels in the metric's
 * identity and in `observedAt` (midnight UTC of that date), and `official-daily-close` rides with
 * every fact so no conclusion reads a daily series as the explanation of an intraday move. FRED's
 * `.` missing marker never reaches here as a number — the query drops a level that fails its own
 * bounds — and a period the analysis clock has not reached is dropped rather than shown as current.
 *
 * No arithmetic beyond the panel's own term spread and day-over-day change: a rate is a level, a
 * change is quoted in basis points, and nothing is annualised, averaged or compounded.
 */
export function projectMacroRates(
  snapshot: MacroRatesSnapshot | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
): void {
  const projection: Projection = { asOf, facts, caveats, observations }
  const view = readableView(snapshot, asOf)
  if (!view) {
    observations.macro = mergeDomainObservation(observations.macro,
      observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable]))
    return
  }
  if (view.readings.length === 0) {
    observations.macro = mergeDomainObservation(observations.macro,
      observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]))
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
    return
  }

  const bySeries = new Map(view.readings.map(reading => [reading.seriesId, reading] as const))
  let factCount = 0
  const add = (metric: string, value: number, unit: string, reading: MacroRatesReading, suffix: string): void => {
    projection.facts.push(fact(
      'macro', 'us-treasury', metric, value, unit, macroRatesSnapshotPublicPolicy.sourceId,
      `${reading.period}T00:00:00.000Z`, projection.asOf, 'comparable', suffix
    ))
    factCount += 1
  }
  // The four series the block reads, in its order: the 10-year headline, its real counterpart, and
  // the two legs of the extras. A series the store cannot answer contributes nothing at all.
  //
  // **The curve's other tenors are deliberately absent.** The snapshot carries 3M/5Y/30Y and a
  // 10Y−3M spread so the panel can draw the curve; they are additions to the *reading contract*, not
  // new analysis facts. Whether the model should cite them is a separate decision (currently
  // `exclude`: the four above plus 10Y−2Y already answer "what is the rate environment", and adding
  // more changes the prompt budget and the wording). A future candidate, not an omission — do not
  // "complete the list" here without that decision.
  for (const [seriesId, metric, unit, suffix] of [
    [macroRatesSnapshotPublicPolicy.series.us10y, MACRO_RATES_FACT_METRICS.us10y, 'percent', 'level'],
    [macroRatesSnapshotPublicPolicy.series.real10y, MACRO_RATES_FACT_METRICS.realRate, 'percent', 'level'],
    [macroRatesSnapshotPublicPolicy.series.us2y, MACRO_RATES_FACT_METRICS.us2y, 'percent', 'level'],
    [macroRatesSnapshotPublicPolicy.series.breakeven10y, MACRO_RATES_FACT_METRICS.breakevenInflation, 'percent', 'level']
  ] as const) {
    const reading = bySeries.get(seriesId)
    if (reading) add(metric, reading.actual, unit, reading, suffix)
    // The day-over-day change the daily block prints beside the level, in basis points: a yield
    // difference is never stated as a percent, and it is rounded to the basis point the reader sees
    // (`changeSet` / `buildUstRows` in `ustCurveModel`) so the fact and the cell cannot state two
    // different numbers.
    //
    // 精度口径（用户 2026-11-22 确认，本版不改表里的精度）：表里四档变化按**整数 bp**——就是读者
    // 看到的那一格；契约里的两条价差与图上起点归一按 **0.1 bp**。负号统一 `−`（U+2212），不混用
    // ASCII 的 `-`，否则同一屏两种横线。改这三档任何一处，都要同时改这条注释与用例。
    if (reading && reading.previous !== undefined) add(`${metric}-change-1d`, basisPoints(reading.actual - reading.previous), 'bp', reading, `${suffix}-change-1d`)
  }
  const long = bySeries.get(TERM_SPREAD_LEGS.long)
  const short = bySeries.get(TERM_SPREAD_LEGS.short)
  if (long && short) {
    // **读契约算好的那一条，不自己减两腿**（用户 2026-11-30）：同一个差值现在有三处消费（分析事实、
    // 曲线卡、简报），各减一次就会各说一个数；契约在「两腿同一天都有收盘」时才算，且按 0.01bp 取整。
    // 这条价差还必须落在 10Y 那一格自己的观测日上——并排的两个数要能互减。
    const spread = view.spreads.find(entry => entry.key === TERM_SPREAD_KEY && entry.period === long.period)
    if (spread) add(MACRO_RATES_FACT_METRICS.termSpread10y2y, basisPoints(spread.actual), 'bp', long, 'term-spread')
    else if (long.period !== short.period) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroRatesMixedPeriods)
  }
  caveats.add(MACRO_RATES_READ_CAVEAT)
  observations.macro = mergeDomainObservation(observations.macro, observation(
    factCount > 0 ? 'available' : 'empty', factCount > 0 ? 'fresh' : 'missing', factCount, 0,
    factCount > 0 ? [MACRO_RATES_READ_CAVEAT] : [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]
  ))
  if (factCount === 0) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
}

/**
 * The snapshot as this projection may read it: a reading is a day the analysis clock has reached.
 *
 * A reading whose observation date is ahead of `asOf` is a look-ahead — the value is genuine but it
 * did not exist at the analysis boundary — so it is dropped rather than restated as current.
 */
function readableView(
  snapshot: MacroRatesSnapshot | undefined,
  asOf: string
): Readonly<{ readings: readonly MacroRatesReading[]; spreads: readonly MacroRatesSpread[] }> | undefined {
  if (!snapshot || snapshot.state === 'unavailable') return undefined
  if (!Array.isArray(snapshot.readings)) return undefined
  const cutoff = asOf.slice(0, 10)
  // 价差是契约**已有**的字段，不是这里新派生的：只做同一道截止过滤（价差落在 asOf 之后就是前视）。
  const spreads = Array.isArray(snapshot.spreads)
    ? snapshot.spreads.filter(spread =>
        typeof spread?.key === 'string' && typeof spread.actual === 'number' &&
        typeof spread.period === 'string' && spread.period <= cutoff)
    : []
  return {
    readings: snapshot.readings.filter(reading =>
      isReading(reading) && macroRatesSnapshotPublicPolicy.seriesIds.includes(reading.seriesId) && reading.period <= cutoff),
    spreads
  }
}

/**
 * A yield difference in basis points, rounded to the basis point.
 *
 * Binary floating point turns `4.15 - 4.0` into `0.15000000000000036`; the panel prints the rounded
 * figure, and a fact carrying the raw product would state a number the reader cannot see anywhere.
 */
function basisPoints(delta: number): number {
  return Math.round(delta * 100)
}

function isReading(value: MacroRatesReading | undefined): value is MacroRatesReading {
  if (!value || typeof value !== 'object') return false
  const record = value as Partial<MacroRatesReading>
  return typeof record.seriesId === 'string' && typeof record.metricKey === 'string' &&
    typeof record.actual === 'number' && Number.isFinite(record.actual) &&
    (record.previous === undefined || (typeof record.previous === 'number' && Number.isFinite(record.previous))) &&
    typeof record.period === 'string' && macroRatesSnapshotPublicPolicy.observationDatePattern.test(record.period)
}
