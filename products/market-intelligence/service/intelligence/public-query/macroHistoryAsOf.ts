import { macroMarketSnapshotPublicPolicy, type MacroMarketWindow } from '../../../contracts/macro/macroMarketSnapshotContracts'
import { macroRatesSnapshotPublicPolicy } from '../../../contracts/macro/macroRatesSnapshotContracts'
import { macroMarketPolicy } from '../macro-market/macroMarketPolicy'
import { realMarketApiPolicy } from '../macro-market/realMarketApiPolicy'
import { macroMarketReturnAt, macroMarketWindows } from '../macro-market/macroMarketReturns'
import { utcDayCloseSeries, type UtcDayCloseSeries } from '../../../contracts/utcDayCloseSeries'
import type { MacroMarketStore } from '../macro-market/macroMarketStore'
import type { MetricIntelligenceEvent } from '../schema/intelligenceMetricEvent'

/**
 * The dollar, gold and the two 10-year yields as they stood at an instant.
 *
 * This is the product's only historical read of those four series, and it exists because a briefing
 * is frozen at its cutoff but generated hours later: the 21:00 snapshot is not the 08:00 market, and
 * a backfill that filled the gap with it would be the masquerade it is here to prevent.
 *
 * Where the numbers come from — no collection is triggered, and nothing here touches the network:
 *
 * - **dxy / gold**: the macro-market store already keeps a point per five-minute bar. The projection
 *   reads the newest point at or before the instant, through `latestAt`, so a stored bar stamped
 *   after the instant can never be read as if it had existed. The dollar follows the same instrument
 *   preference the panel applies, applied to the truncated series: the licensed index answers while
 *   it exists, and this product's own basket synthesis answers only while it is *newer* than the
 *   licensed series it replaces — labelled `synthetic`, never presented as the official index.
 * - **us10y / us10y-real**: FRED's daily closes, already parsed into the pipeline's metric events.
 *   An observation for day D is visible once D has ended in UTC, the same rule the daily brief
 *   applies to the current snapshot, so the day a cutoff falls in is dropped rather than restated.
 *
 * The same two stores also answer a **UTC daily close sequence** (`readDailyCloses`): the last stored
 * close of each UTC day, for the percentile the briefing and the cards both need. It is here, at the
 * read port, and not in the document builder: a percentile derived twice — once for the brief and
 * once for the card — is how the same row ends up printed at two different numbers. The sequence
 * itself carries no percentile; that is one pure function above this layer.
 *
 * How far back each store reaches, stated rather than assumed:
 *
 * - the macro-market store keeps five-minute points for the newest eight days, one point per hour
 *   from there to thirty days, and nothing older (`barRetentionPolicy`);
 * - the FRED metric events are never pruned, but the collector stores only the newest observation of
 *   each fetch, so the history is one event per *collected* trading day. A day on which this app did
 *   not run is absent rather than back-filled, and this projection reports that absence instead of
 *   reaching for the newest close.
 */

const DAY_MS = 24 * 60 * 60 * 1_000

export type MacroHistoryAsOfSeries = 'dxy' | 'gold' | 'us10y' | 'us10y-real'

export type MacroHistoryAsOfRequest = Readonly<{ series: MacroHistoryAsOfSeries; asOf: string }>

export type MacroHistoryAsOfGapCode =
  | 'invalid-as-of'
  | 'future-as-of'
  | 'unknown-series'
  /** No stored history answers this instant: an unwired reader, or no observation at or before it. */
  | 'historical-as-of-unavailable'
  | 'query-unavailable'

export type MacroHistoryAsOfReading = Readonly<{
  state: 'available'
  series: MacroHistoryAsOfSeries
  /** What actually answered: `dxy-real`, `dxy-synthetic`, `xau-usd`, `DGS10` or `DFII10`. */
  seriesId: string
  asOf: string
  value: number
  /** The observation instant of the point that answered, always at or before `asOf`. */
  observedAt: string
  method: string
  sourceUrl: string
  /** Set only when the dollar row is answered by this product's own basket rather than ICE's index. */
  synthetic?: true
  /**
   * The windows the stored series could answer *at this instant*, using the same ladder and the same
   * tolerance rule as the current snapshot. Absent windows are holes, not flat markets; a caller that
   * prints a change must not substitute the change since whenever the last point happened to land.
   */
  returns?: Readonly<Partial<Record<MacroMarketWindow, number>>>
  /** A daily series carries the day it closes: `YYYY-MM-DD`. Absent for an intraday point. */
  period?: string
}>

export type MacroHistoryAsOfGap = Readonly<{
  state: 'unavailable'
  series: string
  asOf: string
  gapCode: MacroHistoryAsOfGapCode
  detail: string
}>

export type MacroHistoryAsOfResult = MacroHistoryAsOfReading | MacroHistoryAsOfGap

/**
 * The UTC daily close sequence for the dollar and gold: what a "last N days" percentile is computed
 * from, read at the source port so the card and the brief cannot derive it twice.
 *
 * One UTC day contributes **at most one** sample, and only if the store holds a close inside it. A day
 * with none — a weekend for gold, a gap in the collector — is absent, never carried forward: a filled
 * day raises `samples`, which is the same lie as printing a percentile from five days and calling it
 * twenty. The shape itself is the shared one (`contracts/utcDayCloseSeries`), so the three other read
 * ports that group intraday rows into days cannot disagree with this one about a boundary or a count.
 *
 * The percentile is **not** computed here. This port answers "which days closed, and at what, and how
 * many", so the one pure function above it decides `available` / `insufficient`.
 */
export type MacroHistoryDailySeries = 'dxy' | 'gold'

export type MacroHistoryDailyClosesRequest = Readonly<{
  series: MacroHistoryDailySeries
  asOf: string
  /** How many closed days to return at most; the series is never padded to reach it. */
  limit: number
}>

export type MacroHistoryDailyCloses = Readonly<{
  state: 'available'
  series: MacroHistoryDailySeries
  /** What actually answered: `dxy-real`, `dxy-synthetic` or `xau-usd`. */
  seriesId: string
  asOf: string
  /** The cap the caller asked for; `daily.samples` says how many closed days actually exist. */
  limit: number
  /**
   * The shared daily-close shape: `unit: 'utc-day'`, `samples` (always `points.length`), and
   * oldest-first `points`. A series shorter than `limit` is short history, not a failure.
   */
  daily: UtcDayCloseSeries
  /** Set only when the dollar row is answered by this product's own basket, not ICE's index. */
  synthetic?: true
}>

/**
 * The daily sequence's own gap vocabulary.
 *
 * Separate from the as-of one on purpose: `invalid-limit` is a request shape only this read can see,
 * and the as-of union already feeds an exhaustive map in the backfill tool. Widening that union would
 * force every consumer to grow a branch for a code its own call cannot produce.
 */
export type MacroHistoryDailyClosesGapCode =
  | 'invalid-as-of'
  | 'future-as-of'
  | 'unknown-series'
  | 'invalid-limit'
  | 'historical-as-of-unavailable'
  | 'query-unavailable'

export type MacroHistoryDailyClosesGap = Readonly<{
  state: 'unavailable'
  series: string
  asOf: string
  gapCode: MacroHistoryDailyClosesGapCode
  detail: string
}>

export type MacroHistoryDailyClosesResult = MacroHistoryDailyCloses | MacroHistoryDailyClosesGap

/** The read path names, in one place, so a fact's `method` and its reader cannot disagree. */
export const macroHistoryAsOfPolicy = Object.freeze({
  method: Object.freeze({
    dollarIndex: 'dxy-store-as-of',
    dollarIndexSynthetic: 'dxy-basket-synthesis-as-of',
    gold: 'gold-store-as-of',
    fredDailyClose: 'fred-daily-close-as-of'
  } as const),
  sourceUrl: Object.freeze({
    dollarIndex: `${realMarketApiPolicy.baseUrl}/api/v1/price`,
    /** The basket the synthesis is computed from, which is a different source from the licensed index. */
    dollarIndexSynthetic: macroMarketPolicy.baseUrl,
    gold: `${realMarketApiPolicy.baseUrl}/api/v1/price`,
    fredDailyClose: 'https://fred.stlouisfed.org/series'
  } as const),
  canonicalUtcMillisPattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
})

/**
 * How far back the read looks for its samples, and how many it will look for.
 *
 * `maximumSamples` is a spending guard, not a product number: a caller asking for a century would
 * page a bar store that keeps thirty days and get a silently short answer either way. The product's
 * twenty lives with the percentile, not here.
 *
 * `lookbackCalendarDays` comes from what the store can hold: both series close five days in seven
 * (gold and the index both shut for the weekend), so 1.5× the requested samples plus two days cannot
 * hide a closed day that is stored. Reading wider than retention is harmless — the range scan simply
 * returns nothing older.
 */
export const macroHistoryDailyClosesPolicy = Object.freeze({
  maximumSamples: 120,
  lookbackCalendarDays: (limit: number): number => Math.ceil(limit * 1.5) + 2
} as const)

export type MacroHistoryAsOfDeps = Readonly<{
  /** The macro-market store, or `undefined` when it is not part of this build. */
  macroMarket?: Pick<MacroMarketStore, 'latestAt' | 'series'>
  /** The pipeline's stored metric events, or `undefined` when that store is not wired. */
  listMetricEvents?: () => readonly MetricIntelligenceEvent[]
  now?: () => number
}>

export function createMacroHistoryAsOfQuery(deps: MacroHistoryAsOfDeps) {
  function read(request: MacroHistoryAsOfRequest): MacroHistoryAsOfResult {
    const asOf = typeof request?.asOf === 'string' ? request.asOf.trim() : ''
    const series = request?.series
    if (!isCanonicalInstant(asOf)) {
      return gap(series, asOf, 'invalid-as-of', 'asOf must be a canonical UTC instant, for example 2026-10-30T00:00:00.000Z.')
    }
    const asOfMs = Date.parse(asOf)
    if (asOfMs > (deps.now ?? Date.now)()) {
      return gap(series, asOf, 'future-as-of', 'asOf is after the current time; a historical read may not answer the future.')
    }
    try {
      if (series === 'dxy') return dollarReading(deps, asOf, asOfMs)
      if (series === 'gold') return goldReading(deps, asOf, asOfMs)
      if (series === 'us10y' || series === 'us10y-real') return rateReading(deps, series, asOf, asOfMs)
      return gap(series, asOf, 'unknown-series', `no historical read answers the series ${String(series)}.`)
    } catch {
      return gap(series, asOf, 'query-unavailable', 'the stored series could not be read.')
    }
  }

  /**
   * The newest closed UTC days for one of the two intraday series, at most `limit` of them.
   *
   * Written as its own request shape rather than a flag on `read`: an instant answer and a window
   * answer are different questions, and folding them together would let a caller ask for "the value
   * as of yesterday's close" and get whichever one the flag forgot to switch.
   */
  function readDailyCloses(request: MacroHistoryDailyClosesRequest): MacroHistoryDailyClosesResult {
    const asOf = typeof request?.asOf === 'string' ? request.asOf.trim() : ''
    const series = request?.series
    if (!isCanonicalInstant(asOf)) {
      return dailyGap(series, asOf, 'invalid-as-of', 'asOf must be a canonical UTC instant, for example 2026-10-30T00:00:00.000Z.')
    }
    if (series !== 'dxy' && series !== 'gold') {
      return dailyGap(series, asOf, 'unknown-series', `no daily sequence answers the series ${String(series)}; the two are dxy and gold.`)
    }
    const limit = request?.limit
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > macroHistoryDailyClosesPolicy.maximumSamples) {
      return dailyGap(series, asOf, 'invalid-limit', `limit must be an integer from 1 to ${macroHistoryDailyClosesPolicy.maximumSamples}.`)
    }
    const asOfMs = Date.parse(asOf)
    if (asOfMs > (deps.now ?? Date.now)()) {
      return dailyGap(series, asOf, 'future-as-of', 'asOf is after the current time; a historical read may not answer the future.')
    }
    try {
      const store = deps.macroMarket
      if (!store) return dailyGap(series, asOf, 'historical-as-of-unavailable', 'the macro-market store is not wired in this build.')
      const choice = series === 'gold'
        ? { seriesId: macroMarketSnapshotPublicPolicy.series.gold, synthetic: false }
        : dollarSeriesAt(store, asOfMs)
      if (!choice) return dailyGap(series, asOf, 'historical-as-of-unavailable', 'the store holds no point for this series at or before the instant.')
      const fromMs = asOfMs - macroHistoryDailyClosesPolicy.lookbackCalendarDays(limit) * DAY_MS
      // Only days that have ended are handed to the shared grouping: a cutoff at 08:00 local must not
      // take a half-finished day as its close. The grouping itself owns "one sample per day, the
      // newest one, nothing carried forward".
      const closed = store.series(choice.seriesId, fromMs, asOfMs)
        .filter((point) => Number.isSafeInteger(point.atMs) && Number.isFinite(point.value) && point.atMs <= asOfMs)
        .filter((point) => Math.floor(point.atMs / DAY_MS) * DAY_MS + DAY_MS <= asOfMs)
      const daily = utcDayCloseSeries(closed, (point) => new Date(point.atMs).toISOString(), (point) => point.value, limit)
      if (daily.samples === 0) {
        return dailyGap(series, asOf, 'historical-as-of-unavailable', `the store holds no ${choice.seriesId} close for a UTC day that had ended by this instant.`)
      }
      return Object.freeze({
        state: 'available' as const,
        series,
        seriesId: choice.seriesId,
        asOf,
        limit,
        daily,
        ...(choice.synthetic ? { synthetic: true as const } : {})
      })
    } catch {
      return dailyGap(series, asOf, 'query-unavailable', 'the stored series could not be read.')
    }
  }

  return { read, readDailyCloses }
}

function dailyGap(
  series: unknown,
  asOf: string,
  gapCode: MacroHistoryDailyClosesGapCode,
  detail: string
): MacroHistoryDailyClosesGap {
  return Object.freeze({ state: 'unavailable' as const, series: String(series ?? ''), asOf, gapCode, detail })
}

export type MacroHistoryAsOfQuery = ReturnType<typeof createMacroHistoryAsOfQuery>

function dollarReading(deps: MacroHistoryAsOfDeps, asOf: string, asOfMs: number): MacroHistoryAsOfResult {
  const store = deps.macroMarket
  if (!store) return unwired('dxy', asOf, 'the macro-market store is not wired in this build.')
  const choice = dollarSeriesAt(store, asOfMs)
  if (!choice) {
    const [licensedId, synthesizedId] = macroMarketSnapshotPublicPolicy.dollarIndexPreference
    return unwired('dxy', asOf, `the store holds no ${licensedId} or ${synthesizedId} point at or before this instant.`)
  }
  return choice.synthetic
    ? pointReading(deps, 'dxy', choice.seriesId, asOf, choice.point, macroHistoryAsOfPolicy.method.dollarIndexSynthetic, macroHistoryAsOfPolicy.sourceUrl.dollarIndexSynthetic, true)
    : pointReading(deps, 'dxy', choice.seriesId, asOf, choice.point, macroHistoryAsOfPolicy.method.dollarIndex, macroHistoryAsOfPolicy.sourceUrl.dollarIndex)
}

/**
 * Which dollar instrument answers at an instant, and the point it answered with.
 *
 * The panel's rule, applied to what existed at the instant: the licensed index answers while it
 * exists, and the basket synthesis answers only while it is *newer* than the licensed series it
 * replaces — so an expired fallback never displaces a real one.
 *
 * One function for both readers (the instant point and the UTC daily sequence): the sequence has to
 * be labelled with the same instrument the row is showing, or a percentile is computed across two
 * different instruments and printed as one row.
 */
function dollarSeriesAt(
  store: Pick<MacroMarketStore, 'latestAt'>,
  atOrBeforeMs: number
): Readonly<{ seriesId: string; point: Readonly<{ atMs: number; value: number }>; synthetic: boolean }> | undefined {
  const [licensedId, synthesizedId] = macroMarketSnapshotPublicPolicy.dollarIndexPreference
  const licensed = store.latestAt(licensedId, atOrBeforeMs)
  const synthesized = store.latestAt(synthesizedId, atOrBeforeMs)
  if (licensed && (!synthesized || synthesized.atMs <= licensed.atMs)) {
    return { seriesId: licensedId, point: licensed, synthetic: false }
  }
  if (synthesized) return { seriesId: synthesizedId, point: synthesized, synthetic: true }
  return undefined
}

function goldReading(deps: MacroHistoryAsOfDeps, asOf: string, asOfMs: number): MacroHistoryAsOfResult {
  const store = deps.macroMarket
  if (!store) return unwired('gold', asOf, 'the macro-market store is not wired in this build.')
  const seriesId = macroMarketSnapshotPublicPolicy.series.gold
  const point = store.latestAt(seriesId, asOfMs)
  if (!point) return unwired('gold', asOf, `the store holds no ${seriesId} point at or before this instant.`)
  return pointReading(deps, 'gold', seriesId, asOf, point, macroHistoryAsOfPolicy.method.gold, macroHistoryAsOfPolicy.sourceUrl.gold)
}

function rateReading(deps: MacroHistoryAsOfDeps, series: 'us10y' | 'us10y-real', asOf: string, asOfMs: number): MacroHistoryAsOfResult {
  const listMetricEvents = deps.listMetricEvents
  if (!listMetricEvents) return unwired(series, asOf, 'the metric-event store is not wired in this build.')
  const seriesId = series === 'us10y' ? macroRatesSnapshotPublicPolicy.series.us10y : macroRatesSnapshotPublicPolicy.series.real10y
  const metricKey = series === 'us10y' ? macroRatesSnapshotPublicPolicy.metricKeys.DGS10 : macroRatesSnapshotPublicPolicy.metricKeys.DFII10
  const events = listMetricEvents()
  if (!Array.isArray(events)) return gap(series, asOf, 'query-unavailable', 'the stored metric events could not be listed.')
  const levelsByPeriod = new Map<string, number[]>()
  for (const event of events) {
    const period = ratePeriod(event, metricKey, asOfMs)
    if (!period) continue
    const bucket = levelsByPeriod.get(period)
    if (bucket) bucket.push(event.actual)
    else levelsByPeriod.set(period, [event.actual])
  }
  // Newest visible day first. A day the store contradicts itself about is skipped rather than
  // resolved by row order, exactly as the current snapshot refuses an ambiguous reading.
  const periods = [...levelsByPeriod.keys()].sort()
  for (let index = periods.length - 1; index >= 0; index -= 1) {
    const levels = levelsByPeriod.get(periods[index])!
    if (!levels.every((level) => level === levels[0])) continue
    return Object.freeze({
      state: 'available' as const,
      series,
      seriesId,
      asOf,
      value: levels[0],
      observedAt: `${periods[index]}T00:00:00.000Z`,
      method: macroHistoryAsOfPolicy.method.fredDailyClose,
      sourceUrl: `${macroHistoryAsOfPolicy.sourceUrl.fredDailyClose}/${seriesId}`,
      period: periods[index]
    })
  }
  return unwired(series, asOf, `the store holds no ${seriesId} close for a day that had ended by this instant.`)
}

/**
 * The trade date a stored FRED event answers, or `undefined` when it answers nothing at this instant.
 *
 * Two visibility gates, both necessary: FRED's own release stamp may not be ahead of the instant, and
 * the observation day must have ended — a close for day D is the close of D, so it is known once D is
 * over in UTC and never before. The second gate is the one that matters for an 08:00 cutoff, because
 * the collector stamps `releaseTime` at midnight of the observation day rather than at publication.
 */
function ratePeriod(event: MetricIntelligenceEvent | undefined, metricKey: string, asOfMs: number): string | undefined {
  if (!event || typeof event !== 'object') return undefined
  if (event.sourceId !== macroRatesSnapshotPublicPolicy.sourceId || event.metricKey !== metricKey) return undefined
  const period = event.period
  if (typeof period !== 'string' || !macroRatesSnapshotPublicPolicy.observationDatePattern.test(period)) return undefined
  const periodMs = Date.parse(`${period}T00:00:00.000Z`)
  if (!Number.isFinite(periodMs) || new Date(periodMs).toISOString().slice(0, 10) !== period) return undefined
  if (!Number.isFinite(event.actual) || Math.abs(event.actual) > macroRatesSnapshotPublicPolicy.maximumLevelAbs) return undefined
  if (typeof event.releaseTime !== 'string' || !macroHistoryAsOfPolicy.canonicalUtcMillisPattern.test(event.releaseTime)) return undefined
  const releaseMs = Date.parse(event.releaseTime)
  if (!Number.isFinite(releaseMs) || releaseMs > asOfMs) return undefined
  return periodMs + DAY_MS > asOfMs ? undefined : period
}

function pointReading(
  deps: MacroHistoryAsOfDeps,
  series: MacroHistoryAsOfSeries,
  seriesId: string,
  asOf: string,
  point: Readonly<{ atMs: number; value: number }>,
  method: string,
  sourceUrl: string,
  synthetic = false
): MacroHistoryAsOfResult {
  if (!Number.isSafeInteger(point.atMs) || !Number.isFinite(point.value)) {
    return gap(series, asOf, 'historical-as-of-unavailable', `the stored ${seriesId} point is not a readable observation.`)
  }
  const observedAt = new Date(point.atMs).toISOString()
  if (observedAt > asOf) {
    return gap(series, asOf, 'historical-as-of-unavailable', `the stored ${seriesId} observation ${observedAt} is newer than the requested instant.`)
  }
  return Object.freeze({
    state: 'available' as const,
    series,
    seriesId,
    asOf,
    value: point.value,
    observedAt,
    method,
    sourceUrl,
    // Returns are anchored on the point that answered, so the 21:00 bar can neither become the
    // level nor move a percentage that belongs to the cutoff.
    returns: Object.freeze(returnsAt(deps.macroMarket, seriesId, point)),
    ...(synthetic ? { synthetic: true as const } : {})
  })
}

/** The windows the stored series could answer at the anchored instant; holes stay absent. */
function returnsAt(
  store: Pick<MacroMarketStore, 'series'> | undefined,
  seriesId: string,
  anchor: Readonly<{ atMs: number; value: number }>
): Partial<Record<MacroMarketWindow, number>> {
  if (!store) return {}
  const returns: Partial<Record<MacroMarketWindow, number>> = {}
  for (const window of macroMarketWindows) {
    const value = macroMarketReturnAt(store, seriesId, window, anchor)
    if (value.state === 'available') returns[window] = value.percent
  }
  return returns
}

function unwired(series: MacroHistoryAsOfSeries, asOf: string, detail: string): MacroHistoryAsOfGap {
  return gap(series, asOf, 'historical-as-of-unavailable', detail)
}

function gap(series: unknown, asOf: string, gapCode: MacroHistoryAsOfGapCode, detail: string): MacroHistoryAsOfGap {
  return Object.freeze({ state: 'unavailable' as const, series: String(series ?? ''), asOf, gapCode, detail })
}

function isCanonicalInstant(value: unknown): value is string {
  return typeof value === 'string' && macroHistoryAsOfPolicy.canonicalUtcMillisPattern.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}
