import { beforeAll, expect, it } from 'vitest'

import {
  analyzeCrossAssetHistory,
  crossAssetAnalyticsPolicy,
  crossAssetContractPolicy,
  crossAssetLegDirection,
  crossAssetMacroCurvePolicy,
  crossAssetMacroCurves,
  crossAssetObservationPolicy,
  crossAssetReadingPolicy,
  resolveCrossAssetReading
} from '@capabilities/market-watch/browser'
import { barRetentionPolicy } from '@capabilities/data-sources'
import {
  currentTraceabilityOwners,
  resolveTraceability,
  resolveTraceabilityPolicyRefs,
  traceabilityCatalog
} from '@platform/ai/analysis-run/provenance/traceabilityCatalog'
import { explainFigure } from '@platform/ai/analysis-run/provenance/traceabilityExplain'
import { registerTraceabilityOwners } from './traceabilityOwners'

beforeAll(() => {
  registerTraceabilityOwners()
})

const refsOf = (id: string) => resolveTraceabilityPolicyRefs(resolveTraceability(id)!)

it('reads the reading family\'s numbers from the capability policies, not from a copy', () => {
  const refs = refsOf('cross-market-reading')
  expect(refs['flat-band.dxy']).toBe(crossAssetObservationPolicy.flatPercent.dxy)
  expect(refs['flat-band.gold']).toBe(crossAssetObservationPolicy.flatPercent.gold)
  expect(refs['flat-band.index']).toBe(crossAssetObservationPolicy.flatPercent.index)
  expect(refs['flat-band.btc']).toBe(crossAssetObservationPolicy.flatPercent.btc)
  expect(Number(refs['band.window-scale-24h'])).toBeCloseTo(Math.sqrt(24), 10)
  expect(refs['reading.window']).toBe(crossAssetReadingPolicy.window)
  expect(refs['reading.window']).toBe('24h')
  expect(refs['correlation.interval']).toBe('5m')
  expect(refs['correlation.minimumPairs']).toBe(crossAssetContractPolicy.minimumPairs)
  expect(refs['correlation.expectedPairs']).toBe(crossAssetContractPolicy.expectedPairs)
})

it('states the retention tiers and the chart stride from the policies that decide them', () => {
  const refs = refsOf('chart-sampling')
  expect(refs['retention.hot-ms']).toBe(barRetentionPolicy.hotMs)
  expect(refs['retention.hot-ms']).toBe(8 * 24 * 3_600_000)
  expect(refs['retention.cold-ms']).toBe(30 * 24 * 3_600_000)
  expect(refs['chart.stride-7d']).toBe(12)
  expect(Object.keys(refs)).not.toContain('chart.carry-ms')
})

it('names only functions that really exist after assembly', () => {
  const { functionRefs } = currentTraceabilityOwners()
  for (const entry of traceabilityCatalog) {
    for (const name of entry.formula.functionRefs) {
      expect(Object.hasOwn(functionRefs, name), `${entry.id} → ${name}`).toBe(true)
    }
  }
  expect(functionRefs.crossAssetLegDirection).toBe(crossAssetLegDirection)
  expect(functionRefs.resolveCrossAssetReading).toBe(resolveCrossAssetReading)
  expect(functionRefs.analyzeCrossAssetHistory).toBe(analyzeCrossAssetHistory)
  expect(functionRefs.crossAssetMacroCurves).toBe(crossAssetMacroCurves)
  expect(functionRefs['__missing__']).toBeUndefined()
  expect(crossAssetAnalyticsPolicy.curveStride['7d']).toBe(12)
  expect(crossAssetMacroCurvePolicy.maxCarryMs).toBeGreaterThan(0)
})

it('explains a family it owns with the numbers read from their owners', () => {
  const answer = explainFigure('cross-market-reading')
  expect(answer.state).toBe('available')
  if (answer.state !== 'available') return
  expect(answer.nameKey).toBe('provenance.cross-market-reading.title')
  expect(answer.values['flat-band.dxy']).toBe(crossAssetObservationPolicy.flatPercent.dxy)
  expect(answer.values['flat-band.btc']).toBe(crossAssetObservationPolicy.flatPercent.btc)
  expect(Number(answer.values['band.window-scale-24h'])).toBeCloseTo(Math.sqrt(24), 10)
  expect(answer.values['reading.window']).toBe('24h')
  expect(answer.values['correlation.interval']).toBe('5m')
  expect(answer.formula.functionRefs).toContain('resolveCrossAssetReading')
  expect(answer.cadence).toEqual({ kind: 'bar', intervalMs: 300_000 })
})

it('keeps the readingReasons vocabulary aligned with the traceability catalog', () => {
  const family = traceabilityCatalog.find(entry => entry.id === 'cross-market-reading')
  expect(family, '可追溯目录里没有 cross-asset-reading 这一族').toBeDefined()
  const contract = [...crossAssetContractPolicy.readingReasons].sort()
  const catalog = [...(family!.degradations ?? [])].sort()
  expect(catalog, `契约 ${contract.join('/')} 与目录 ${catalog.join('/')} 不一致`).toEqual(contract)
})
