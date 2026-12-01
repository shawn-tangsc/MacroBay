import { describe, expect, it } from 'vitest'

import {
  createMacroHistoryAsOfQuery,
  type MacroHistoryAsOfDeps
} from './macroHistoryAsOf'
import type { MacroMarketStore } from '../macro-market/macroMarketStore'
import type { MetricIntelligenceEvent } from '../schema/intelligenceMetricEvent'

/** The 08:00 edition cutoff in Asia/Shanghai, which is midnight UTC. */
const CUTOFF = '2026-10-30T00:00:00.000Z'
/** 21:00 the same local day: the moment the edition is actually generated. */
const GENERATED_AT = '2026-10-30T13:00:00.000Z'
const NOW_MS = Date.parse(GENERATED_AT)

type Point = Readonly<{ series: string; atMs: number; value: number }>

/** The store's as-of read, over a fixture: newest point at or before the instant, per series. */
function store(points: readonly Point[]): Pick<MacroMarketStore, 'latestAt' | 'series'> {
  const sorted = [...points].sort((left, right) => left.atMs - right.atMs)
  return {
    latestAt: (seriesId, atOrBeforeMs) => {
      const latest = sorted.filter((point) => point.series === seriesId && point.atMs <= atOrBeforeMs).at(-1)
      return latest ? { atMs: latest.atMs, value: latest.value } : undefined
    },
    series: (seriesId, fromMs, toMs) => sorted
      .filter((point) => point.series === seriesId && point.atMs >= fromMs && point.atMs <= toMs)
  }
}

function rateEvent(overrides: Partial<MetricIntelligenceEvent> = {}): MetricIntelligenceEvent {
  return {
    metricEventId: 'metric-1',
    itemId: 'item-1',
    sourceId: 'fred-rates-liquidity',
    metricKey: 'US_10Y_YIELD',
    metricName: 'US 10Y Yield',
    metricKind: 'treasury-yield',
    actual: 4.15,
    period: '2026-10-29',
    releaseTime: '2026-10-29T00:00:00.000Z',
    comparisonBasis: 'level',
    surpriseDirection: 'unknown',
    metricVersion: 'v1',
    ...overrides
  }
}

function query(overrides: Partial<MacroHistoryAsOfDeps> = {}) {
  return createMacroHistoryAsOfQuery({ now: () => NOW_MS, ...overrides })
}

const points: readonly Point[] = [
  { series: 'dxy-real', atMs: Date.parse('2026-10-29T23:55:00.000Z'), value: 100.2 },
  // The 21:00 read: stored, but it describes a market the 08:00 handoff never saw.
  { series: 'dxy-real', atMs: Date.parse('2026-10-30T12:55:00.000Z'), value: 101.5 },
  { series: 'xau-usd', atMs: Date.parse('2026-10-29T23:50:00.000Z'), value: 4150.25 },
  { series: 'xau-usd', atMs: Date.parse('2026-10-30T12:50:00.000Z'), value: 4200 }
]

describe('macro history as-of projection', () => {
  it('answers the dollar as it stood at the cutoff, not the bar collected hours later', () => {
    const result = query({ macroMarket: store(points) }).read({ series: 'dxy', asOf: CUTOFF })

    expect(result).toEqual({
      state: 'available',
      series: 'dxy',
      seriesId: 'dxy-real',
      asOf: CUTOFF,
      value: 100.2,
      observedAt: '2026-10-29T23:55:00.000Z',
      method: 'dxy-store-as-of',
      sourceUrl: 'https://api.realmarketapi.com/api/v1/price',
      // No bar sits near 24h before the answering point in this fixture, so the window stays absent.
      returns: {}
    })
  })

  it('computes the 24h return from the bar that answered, not from the newest stored bar', () => {
    const withHistory: readonly Point[] = [
      ...points,
      { series: 'dxy-real', atMs: Date.parse('2026-10-29T00:00:00.000Z'), value: 100 },
      // A bar after the cutoff that would move the return if it were used as the anchor.
      { series: 'dxy-real', atMs: Date.parse('2026-10-30T12:00:00.000Z'), value: 120 }
    ]
    const result = query({ macroMarket: store(withHistory) }).read({ series: 'dxy', asOf: CUTOFF })
    expect(result).toMatchObject({
      state: 'available', value: 100.2, observedAt: '2026-10-29T23:55:00.000Z',
      returns: { '24h': (100.2 / 100 - 1) * 100 }
    })
  })

  it('answers gold at the instant, and never the newer bar', () => {
    const result = query({ macroMarket: store(points) }).read({ series: 'gold', asOf: CUTOFF })

    expect(result).toMatchObject({
      state: 'available', seriesId: 'xau-usd', value: 4150.25,
      observedAt: '2026-10-29T23:50:00.000Z', method: 'gold-store-as-of'
    })
  })

  it('keeps the licensed dollar while it exists, and labels the synthesis only while it is newer', () => {
    const syntheticOlder = [
      ...points,
      { series: 'dxy-synthetic', atMs: Date.parse('2026-10-29T23:45:00.000Z'), value: 100.1 }
    ]
    expect(query({ macroMarket: store(syntheticOlder) }).read({ series: 'dxy', asOf: CUTOFF }))
      .toMatchObject({ state: 'available', seriesId: 'dxy-real', value: 100.2 })

    const syntheticNewer = [
      { series: 'dxy-real', atMs: Date.parse('2026-10-29T20:00:00.000Z'), value: 99.4 },
      { series: 'dxy-synthetic', atMs: Date.parse('2026-10-29T23:45:00.000Z'), value: 100.1 }
    ]
    const fallback = query({ macroMarket: store(syntheticNewer) }).read({ series: 'dxy', asOf: CUTOFF })
    expect(fallback).toMatchObject({
      state: 'available', seriesId: 'dxy-synthetic', value: 100.1,
      method: 'dxy-basket-synthesis-as-of', synthetic: true
    })
    // The computed level must never be presented under the licensed index's provenance.
    expect(fallback.state === 'available' && fallback.sourceUrl).toBe('https://api.twelvedata.com')
  })

  it('answers historical-as-of-unavailable rather than a current value when no history exists', () => {
    expect(query().read({ series: 'dxy', asOf: CUTOFF })).toMatchObject({
      state: 'unavailable', gapCode: 'historical-as-of-unavailable'
    })
    // A store that only holds bars collected *after* the instant cannot answer it either.
    const later = [{ series: 'dxy-real', atMs: Date.parse('2026-10-30T12:55:00.000Z'), value: 101.5 }]
    const result = query({ macroMarket: store(later) }).read({ series: 'dxy', asOf: CUTOFF })
    expect(result).toMatchObject({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' })
    expect('value' in result).toBe(false)
  })

  it('keeps a FRED close only once its observation day has ended', () => {
    const listMetricEvents = () => [
      rateEvent({ metricEventId: 'u-1', period: '2026-10-28', releaseTime: '2026-10-28T00:00:00.000Z', actual: 4.10 }),
      rateEvent({ metricEventId: 'u-2', period: '2026-10-29', releaseTime: '2026-10-29T00:00:00.000Z', actual: 4.15 })
    ]
    const atCutoff = query({ listMetricEvents }).read({ series: 'us10y', asOf: CUTOFF })
    expect(atCutoff).toEqual({
      state: 'available',
      series: 'us10y',
      seriesId: 'DGS10',
      asOf: CUTOFF,
      value: 4.15,
      observedAt: '2026-10-29T00:00:00.000Z',
      method: 'fred-daily-close-as-of',
      sourceUrl: 'https://fred.stlouisfed.org/series/DGS10',
      period: '2026-10-29'
    })

    // Mid-day on the 29th, that day's close is not published yet: the 28th is the newest fact.
    const midday = query({ listMetricEvents }).read({ series: 'us10y', asOf: '2026-10-29T12:00:00.000Z' })
    expect(midday).toMatchObject({ state: 'available', value: 4.10, period: '2026-10-28' })
  })

  it('reads the real 10-year from its own FRED series', () => {
    const listMetricEvents = () => [
      rateEvent({ metricKey: 'US_REAL_YIELD_10Y', actual: 1.85 }),
      rateEvent({ metricEventId: 'u-2', metricKey: 'US_2Y_YIELD', actual: 4.0 })
    ]
    expect(query({ listMetricEvents }).read({ series: 'us10y-real', asOf: CUTOFF })).toMatchObject({
      state: 'available', seriesId: 'DFII10', value: 1.85,
      sourceUrl: 'https://fred.stlouisfed.org/series/DFII10'
    })
  })

  it('drops a close whose release stamp is ahead of the instant', () => {
    const listMetricEvents = () => [
      rateEvent({ period: '2026-10-28', releaseTime: '2026-10-29T23:00:00.000Z', actual: 4.10 })
    ]
    expect(query({ listMetricEvents }).read({ series: 'us10y', asOf: '2026-10-29T12:00:00.000Z' }))
      .toMatchObject({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' })
    // At the cutoff the release has happened, and the same close becomes visible.
    expect(query({ listMetricEvents }).read({ series: 'us10y', asOf: CUTOFF }))
      .toMatchObject({ state: 'available', value: 4.10 })
  })

  it('skips a day the store contradicts itself about instead of resolving it by row order', () => {
    const listMetricEvents = () => [
      rateEvent({ metricEventId: 'u-1', period: '2026-10-28', releaseTime: '2026-10-28T00:00:00.000Z', actual: 4.10 }),
      rateEvent({ metricEventId: 'u-2', period: '2026-10-29', releaseTime: '2026-10-29T00:00:00.000Z', actual: 4.15 }),
      rateEvent({ metricEventId: 'u-3', period: '2026-10-29', releaseTime: '2026-10-29T00:00:00.000Z', actual: 4.19 })
    ]
    expect(query({ listMetricEvents }).read({ series: 'us10y', asOf: CUTOFF }))
      .toMatchObject({ state: 'available', value: 4.10, period: '2026-10-28' })
  })

  it('ignores a FRED event from another source, another series or an unreadable period', () => {
    const listMetricEvents = () => [
      rateEvent({ sourceId: 'fred-macro-legacy' }),
      rateEvent({ metricEventId: 'u-2', metricKey: 'US_2Y_YIELD' }),
      rateEvent({ metricEventId: 'u-3', period: '2026-10-2' }),
      rateEvent({ metricEventId: 'u-4', actual: Number.NaN })
    ]
    expect(query({ listMetricEvents }).read({ series: 'us10y', asOf: CUTOFF }))
      .toMatchObject({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' })
  })

  it('refuses a malformed or future instant and an unknown series', () => {
    const q = query({ macroMarket: store(points) })
    expect(q.read({ series: 'dxy', asOf: '2026-10-30' })).toMatchObject({ gapCode: 'invalid-as-of' })
    expect(q.read({ series: 'dxy', asOf: '2026-10-30T13:00:00.001Z' })).toMatchObject({ gapCode: 'future-as-of' })
    expect(q.read({ series: 'spx' as never, asOf: CUTOFF })).toMatchObject({ gapCode: 'unknown-series' })
  })

  it('turns a throwing store into a named gap instead of a failed read', () => {
    const throwing = {
      latestAt: () => { throw new Error('store down') },
      series: () => { throw new Error('store down') }
    }
    expect(query({ macroMarket: throwing }).read({ series: 'gold', asOf: CUTOFF }))
      .toMatchObject({ state: 'unavailable', gapCode: 'query-unavailable' })
  })
})

/**
 * The UTC daily close sequence: what the percentile above this port is computed from.
 *
 * The two rules that carry the weight are here rather than in a comment: a day the store did not
 * close is an absent sample (filling it would let five days pose as twenty), and the day still
 * running is not a sample at all (a 08:00 cutoff must not take a half-finished day as its close).
 */
describe('macro history UTC daily closes', () => {
  /** A clock past these fixtures: the shared `query()` helper is pinned to the 10-30 edition. */
  const DAILY_NOW_MS = Date.parse('2026-11-20T00:00:00.000Z')
  function dailyQuery(overrides: Partial<MacroHistoryAsOfDeps> = {}) {
    return createMacroHistoryAsOfQuery({ now: () => DAILY_NOW_MS, ...overrides })
  }

  /** A close at 23:55 of `day`, plus an earlier one so "the last close of a day" is testable. */
  function goldDay(day: string, close: number, earlier?: number): readonly Point[] {
    return [
      ...(earlier === undefined ? [] : [{ series: 'xau-usd', atMs: Date.parse(`${day}T09:00:00.000Z`), value: earlier }]),
      { series: 'xau-usd', atMs: Date.parse(`${day}T23:55:00.000Z`), value: close }
    ]
  }

  // 11-02, 11-03, 11-04, then three silent days (a weekend plus a collector gap), then 11-08 .. 11-13.
  const goldHistory: readonly Point[] = [
    ...goldDay('2026-11-02', 4101, 4090),
    ...goldDay('2026-11-03', 4102),
    ...goldDay('2026-11-04', 4103),
    ...goldDay('2026-11-08', 4108),
    ...goldDay('2026-11-09', 4109),
    ...goldDay('2026-11-10', 4110),
    ...goldDay('2026-11-11', 4111),
    ...goldDay('2026-11-12', 4112),
    ...goldDay('2026-11-13', 4113)
  ]
  const AS_OF_CLOSED = '2026-11-14T00:00:00.000Z'

  it('counts only days that closed, and never carries a close into a silent day', () => {
    const result = dailyQuery({ macroMarket: store(goldHistory) })
      .readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 20 })

    expect(result).toMatchObject({ state: 'available', seriesId: 'xau-usd', limit: 20 })
    if (result.state !== 'available') throw new Error('expected an available series')
    expect(result.daily.unit).toBe('utc-day')
    // Nine closed days, not twelve: the three silent days are absent, not filled.
    expect(result.daily.samples).toBe(9)
    expect(result.daily.points.map((point) => point.day)).toEqual([
      '2026-11-02', '2026-11-03', '2026-11-04',
      '2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'
    ])
    // Filling the gap would put a sample on each of these days with the previous close.
    for (const silent of ['2026-11-05', '2026-11-06', '2026-11-07']) {
      expect(result.daily.points.some((point) => point.day === silent)).toBe(false)
    }
    // The day's close is its last observation, not its first.
    expect(result.daily.points[0]).toEqual({ day: '2026-11-02', close: 4101 })
  })

  it('leaves the day still running out of the samples', () => {
    const withToday: readonly Point[] = [
      ...goldHistory,
      // Mid-day of the cutoff day: a close for 11-14 exists only once 11-14 has ended in UTC.
      { series: 'xau-usd', atMs: Date.parse('2026-11-14T07:55:00.000Z'), value: 4200 }
    ]
    const result = dailyQuery({ macroMarket: store(withToday) })
      .readDailyCloses({ series: 'gold', asOf: '2026-11-14T08:00:00.000Z', limit: 20 })

    if (result.state !== 'available') throw new Error('expected an available series')
    expect(result.daily.samples).toBe(9)
    expect(result.daily.points.at(-1)).toEqual({ day: '2026-11-13', close: 4113 })
  })

  it('reports the history it has instead of padding to the requested limit', () => {
    const result = dailyQuery({ macroMarket: store(goldHistory) })
      .readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 20 })

    if (result.state !== 'available') throw new Error('expected an available series')
    // Nine of twenty: the percentile layer decides `insufficient` from this number, and the series
    // must not grow a single day to make that decision easier.
    expect(result.daily.samples).toBe(9)
    expect(result.limit).toBe(20)
  })

  it('keeps the newest days when the cap is smaller than the history', () => {
    const result = dailyQuery({ macroMarket: store(goldHistory) })
      .readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 3 })

    if (result.state !== 'available') throw new Error('expected an available series')
    expect(result.daily.points.map((point) => point.day)).toEqual(['2026-11-11', '2026-11-12', '2026-11-13'])
  })

  it('answers the dollar from the instrument the row is showing, and never mixes the two', () => {
    const dollarPoints: readonly Point[] = [
      // The licensed index, three days, then it expires.
      { series: 'dxy-real', atMs: Date.parse('2026-11-06T23:55:00.000Z'), value: 100 },
      { series: 'dxy-real', atMs: Date.parse('2026-11-07T23:55:00.000Z'), value: 101 },
      { series: 'dxy-real', atMs: Date.parse('2026-11-08T23:55:00.000Z'), value: 102 },
      // The basket, which keeps running past the index's last close.
      ...['2026-11-07', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13']
        .map((day, index) => ({ series: 'dxy-synthetic', atMs: Date.parse(`${day}T23:55:00.000Z`), value: 90 + index }))
    ]
    // While the index is still the newest series, it answers — and only its own days come back.
    const licensed = dailyQuery({ macroMarket: store(dollarPoints) })
      .readDailyCloses({ series: 'dxy', asOf: '2026-11-09T00:00:00.000Z', limit: 20 })
    if (licensed.state !== 'available') throw new Error('expected an available series')
    expect(licensed.seriesId).toBe('dxy-real')
    expect(licensed.synthetic).toBeUndefined()
    expect(licensed.daily.points.map((point) => point.day)).toEqual(['2026-11-06', '2026-11-07', '2026-11-08'])

    // Once the index stops, the basket answers, says so, and brings only its own days: 11-08 belonged
    // to the expired series and must not survive into a percentile computed over the basket.
    const synthetic = dailyQuery({ macroMarket: store(dollarPoints) })
      .readDailyCloses({ series: 'dxy', asOf: AS_OF_CLOSED, limit: 20 })
    if (synthetic.state !== 'available') throw new Error('expected an available series')
    expect(synthetic.seriesId).toBe('dxy-synthetic')
    expect(synthetic.synthetic).toBe(true)
    expect(synthetic.daily.points.map((point) => point.day))
      .toEqual(['2026-11-07', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13'])
  })

  it('names every way a daily sequence cannot be answered', () => {
    expect(dailyQuery({ macroMarket: undefined }).readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 20 }))
      .toMatchObject({ state: 'unavailable', gapCode: 'historical-as-of-unavailable' })
    const q = dailyQuery({ macroMarket: store(goldHistory) })
    expect(q.readDailyCloses({ series: 'gold', asOf: '2026-11-14', limit: 20 })).toMatchObject({ gapCode: 'invalid-as-of' })
    expect(q.readDailyCloses({ series: 'gold', asOf: '2026-11-30T00:00:00.000Z', limit: 20 })).toMatchObject({ gapCode: 'future-as-of' })
    expect(q.readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 0 })).toMatchObject({ gapCode: 'invalid-limit' })
    expect(q.readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 1.5 })).toMatchObject({ gapCode: 'invalid-limit' })
    expect(q.readDailyCloses({ series: 'gold', asOf: AS_OF_CLOSED, limit: 121 })).toMatchObject({ gapCode: 'invalid-limit' })
    expect(q.readDailyCloses({ series: 'us10y' as never, asOf: AS_OF_CLOSED, limit: 20 })).toMatchObject({ gapCode: 'unknown-series' })
    // A store that answers with nothing before the instant is a gap, not an empty series.
    expect(q.readDailyCloses({ series: 'gold', asOf: '2026-09-01T00:00:00.000Z', limit: 20 }))
      .toMatchObject({ gapCode: 'historical-as-of-unavailable' })
  })
})
