import { describe, expect, it } from 'vitest'

import { MARKET_ANALYSIS_CONTEXT_CAVEATS, type AgentFact } from '../../../contracts/marketAnalysisContracts'
import {
  macroRatesSnapshotPublicPolicy,
  type MacroRatesReading
} from '../../../contracts/macro/macroRatesSnapshotContracts'
import type { MacroRatesSnapshot } from '../macro-rates/macroRatesSnapshotQuery'
import {
  MACRO_RATES_FACT_METRICS,
  MACRO_RATES_READ_CAVEAT,
  projectMacroRates
} from './macroRatesFactProjection'
import type { MarketAnalysisDomainObservation } from './domainObservationMerge'

const AS_OF = '2026-10-14T12:00:00.000Z'
const SERIES = macroRatesSnapshotPublicPolicy.series

/** The four readings the dashboard's daily block renders, as the query returns them. */
function readings(): MacroRatesReading[] {
  const day = (period: string, value: number) => [{ period, value }]
  return [
    { seriesId: SERIES.us10y, metricKey: 'US_10Y_YIELD', actual: 4.15, previous: 4.13, period: '2026-10-13', window: day('2026-10-13', 4.15) },
    { seriesId: SERIES.real10y, metricKey: 'US_REAL_YIELD_10Y', actual: 1.85, previous: 1.82, period: '2026-10-13', window: day('2026-10-13', 1.85) },
    { seriesId: SERIES.us2y, metricKey: 'US_2Y_YIELD', actual: 4.0, period: '2026-10-13', window: day('2026-10-13', 4.0) },
    { seriesId: SERIES.breakeven10y, metricKey: 'US_10Y_BREAKEVEN_INFLATION', actual: 2.3, period: '2026-10-13', window: day('2026-10-13', 2.3) }
  ]
}

function snapshot(overrides: Partial<Extract<MacroRatesSnapshot, { state: 'available' | 'empty' }>> = {}): MacroRatesSnapshot {
  return { state: 'available', asOf: AS_OF, readings: readings(), spreads: [], caveats: [MACRO_RATES_READ_CAVEAT], ...overrides }
}

function project(input: MacroRatesSnapshot | undefined, asOf = AS_OF) {
  const facts: AgentFact[] = []
  const caveats = new Set<string>()
  const observations: Partial<Record<'macro', MarketAnalysisDomainObservation>> = {}
  projectMacroRates(input, asOf, facts, caveats, observations)
  return { facts, caveats, observation: observations.macro! }
}

function metric(facts: readonly AgentFact[], name: string): AgentFact | undefined {
  return facts.find(entry => entry.metric === name)
}

/** 契约自己的价差：单位是百分点（0.24 = 24bp），精度 0.01bp。 */
function termSpread(actual: number, period: string) {
  return Object.freeze({
    key: 'us10y-minus-us2y' as const, actual, previous: actual - 0.02, period,
    window: Object.freeze([Object.freeze({ period, value: actual })])
  })
}

describe('projectMacroRates', () => {
  it('states each level as a percent with its observation date and the daily-close caveat', () => {
    const { facts, caveats, observation } = project(snapshot())

    expect(metric(facts, MACRO_RATES_FACT_METRICS.us10y)).toMatchObject({
      domain: 'macro', subject: 'us-treasury', value: 4.15, unit: 'percent',
      sourceId: 'fred-rates-liquidity', observedAt: '2026-10-13T00:00:00.000Z', asOf: AS_OF
    })
    expect(metric(facts, MACRO_RATES_FACT_METRICS.realRate)).toMatchObject({ value: 1.85, unit: 'percent' })
    expect(metric(facts, MACRO_RATES_FACT_METRICS.us2y)).toMatchObject({ value: 4, unit: 'percent' })
    expect(metric(facts, MACRO_RATES_FACT_METRICS.breakevenInflation)).toMatchObject({ value: 2.3, unit: 'percent' })
    // "截至 2026-10-13" has to be readable from the fact itself, not only from the snapshot around it.
    expect(metric(facts, MACRO_RATES_FACT_METRICS.us10y)?.observedAt).toContain('2026-10-13')
    expect([...caveats]).toContain(MACRO_RATES_READ_CAVEAT)
    expect(observation.caveats).toContain(MACRO_RATES_READ_CAVEAT)
    expect(observation).toMatchObject({ queryState: 'available', freshness: 'fresh' })
  })

  it('states a day-over-day change in basis points, never as a percent', () => {
    const { facts } = project(snapshot())

    const change = metric(facts, `${MACRO_RATES_FACT_METRICS.us10y}-change-1d`)
    expect(change).toMatchObject({ unit: 'bp' })
    // 4.15 - 4.13 is 2 basis points, not 0.02 percent and not 2 percent.
    expect(change?.value).toBe(2)
    expect(metric(facts, `${MACRO_RATES_FACT_METRICS.us2y}-change-1d`)).toBeUndefined()
  })

  it('does not subtract the two legs itself: no contract spread → no term-spread fact', () => {
    // 两腿同一天都有值（4.15 − 4.00 = 15bp），但契约没有这条价差 → 不出事实。
    const { facts } = project(snapshot())
    expect(metric(facts, MACRO_RATES_FACT_METRICS.termSpread10y2y)).toBeUndefined()
    // The two legs themselves are still facts; only their difference is not computed here.
    expect(metric(facts, MACRO_RATES_FACT_METRICS.us10y)).toBeDefined()
    expect(metric(facts, MACRO_RATES_FACT_METRICS.us2y)).toBeDefined()
  })

  it('reads the contract spread and states it in basis points', () => {
    // 契约给 0.24pp（= 24bp），故意与两腿之差（15bp）不同：谁自减一次，这里就是 15。
    const sameDay = project(snapshot({ spreads: [termSpread(0.24, '2026-10-13')] }))
    expect(metric(sameDay.facts, MACRO_RATES_FACT_METRICS.termSpread10y2y)).toMatchObject({
      unit: 'bp', value: 24, observedAt: '2026-10-13T00:00:00.000Z'
    })
  })

  it('withholds the spread when the contract only has it for another day, and says why', () => {
    const twoDays = project(snapshot({
      readings: readings().map(reading => reading.seriesId === SERIES.us2y ? { ...reading, period: '2026-10-10' } : reading),
      spreads: [termSpread(0.24, '2026-10-10')]
    }))
    expect(metric(twoDays.facts, MACRO_RATES_FACT_METRICS.termSpread10y2y)).toBeUndefined()
    expect([...twoDays.caveats]).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroRatesMixedPeriods)
    expect(metric(twoDays.facts, MACRO_RATES_FACT_METRICS.us10y)).toBeDefined()
    expect(metric(twoDays.facts, MACRO_RATES_FACT_METRICS.us2y)).toBeDefined()
  })

  it('produces no fact at all for a series the query could not answer', () => {
    const { facts } = project(snapshot({
      readings: readings().filter(reading => reading.seriesId !== SERIES.breakeven10y)
    }))

    expect(metric(facts, MACRO_RATES_FACT_METRICS.breakevenInflation)).toBeUndefined()
    expect(facts.some(entry => entry.value === 0)).toBe(false)
  })

  it('never turns FRED\'s "." missing marker into a zero', () => {
    // The query drops a level that fails its own bounds, so the reading arrives as `.` only when a
    // caller hands the projection a store row directly. It must be refused rather than read as 0.
    const dotted = { seriesId: SERIES.us10y, metricKey: 'US_10Y_YIELD', actual: '.', period: '2026-10-13' }
    const { facts } = project(snapshot({ readings: [dotted as unknown as MacroRatesReading] }))

    expect(metric(facts, MACRO_RATES_FACT_METRICS.us10y)).toBeUndefined()
    expect(facts).toEqual([])
  })

  it('drops a reading whose trading day the analysis clock has not reached', () => {
    const { facts, observation } = project(snapshot({
      readings: [{
        seriesId: SERIES.us10y, metricKey: 'US_10Y_YIELD', actual: 4.15, period: '2026-10-20',
        window: [{ period: '2026-10-20', value: 4.15 }]
      }]
    }))

    expect(facts).toEqual([])
    expect(observation.queryState).toBe('empty')
  })

  it('reports an unwired or empty snapshot as a gap, never as a flat market', () => {
    const unwired = project(undefined)
    expect(unwired.facts).toEqual([])
    expect(unwired.observation).toMatchObject({ queryState: 'unavailable', freshness: 'unavailable' })

    const empty = project({ state: 'empty', asOf: AS_OF, readings: [], spreads: [], caveats: [MACRO_RATES_READ_CAVEAT] })
    expect(empty.facts).toEqual([])
    expect(empty.observation.queryState).toBe('empty')
    expect(empty.observation.caveats).toContain(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
  })
})
