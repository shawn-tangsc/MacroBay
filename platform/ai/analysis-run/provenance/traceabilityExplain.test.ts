import { afterEach, beforeEach, expect, it } from 'vitest'

import { configureTraceabilityOwners, resetTraceabilityOwnersForTests } from './traceabilityCatalog'
import { explainFigure } from './traceabilityExplain'

const policyRefs = {
  'flat-band.dxy': () => 0.06,
  'flat-band.gold': () => 0.04,
  'flat-band.index': () => 0.05,
  'flat-band.btc': () => 0.07,
  'band.window-scale-24h': () => Math.sqrt(24),
  'reading.window': () => '24h',
  'correlation.interval': () => '5m',
  'correlation.minimumPairs': () => 36,
  'correlation.expectedPairs': () => 288,
  'retention.hot-ms': () => 8 * 24 * 3_600_000,
  'retention.cold-ms': () => 30 * 24 * 3_600_000,
  'chart.stride-7d': () => 12,
  'macro.carry-ms': () => 1,
  'macro.anchor-lookback-ms': () => 1,
  'bar.interval-ms': () => 300_000
} as const

beforeEach(() => {
  configureTraceabilityOwners({
    policyRefs,
    functionRefs: {
      crossAssetLegDirection: () => undefined,
      resolveCrossAssetReading: () => undefined,
      analyzeCrossAssetHistory: () => undefined,
      crossAssetMacroCurves: () => undefined
    }
  })
})
afterEach(() => resetTraceabilityOwnersForTests())

it('explains a family it owns with the values read from the configured owner', () => {
  const answer = explainFigure('cross-market-reading')
  expect(answer.state).toBe('available')
  if (answer.state !== 'available') return
  expect(answer.nameKey).toBe('provenance.cross-market-reading.title')
  expect(answer.source.providerIds.length).toBeGreaterThan(0)
  expect(answer.values['flat-band.dxy']).toBe(0.06)
  expect(answer.values['flat-band.btc']).toBe(0.07)
  expect(Number(answer.values['band.window-scale-24h'])).toBeCloseTo(Math.sqrt(24), 10)
  expect(answer.values['reading.window']).toBe('24h')
  expect(answer.values['correlation.interval']).toBe('5m')
  expect(answer.formula.functionRefs).toContain('resolveCrossAssetReading')
  expect(answer.cadence).toEqual({ kind: 'bar', intervalMs: 300_000 })
})

it('reads the sampling family\'s retention tiers from the configured owner', () => {
  const answer = explainFigure('chart-sampling')
  expect(answer.state).toBe('available')
  if (answer.state !== 'available') return
  expect(answer.values['retention.hot-ms']).toBe(8 * 24 * 3_600_000)
  expect(answer.degradations).toEqual(['no-anchor'])
})

it('says "not on this side" for the renderer-owned family, instead of inventing one', () => {
  const answer = explainFigure('daily-rate-row')
  expect(answer).toEqual({ state: 'unavailable', family: 'daily-rate-row', reason: 'not-on-this-side', ownedHere: ['cross-market-reading', 'chart-sampling'] })
})

it('says "no record" for a family nobody has, and never guesses', () => {
  const answer = explainFigure('moon-phase')
  expect(answer.state).toBe('unavailable')
  expect(answer.state === 'unavailable' && answer.reason).toBe('unknown-family')
})
