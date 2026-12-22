import { afterEach, expect, it } from 'vitest'

import { traceabilityPolicy } from '../contracts/provenanceContracts'
import {
  configureTraceabilityOwners,
  isTraceabilityFamilyOwnedHere,
  resetTraceabilityOwnersForTests,
  resolveTraceability,
  resolveTraceabilityPolicyRefs,
  traceabilityCatalog,
  traceabilityFamiliesOwnedHere
} from './traceabilityCatalog'

const TEST_POLICY_REFS = {
  'flat-band.dxy': () => 0.06,
  'flat-band.gold': () => 0.04,
  'flat-band.index': () => 0.05,
  'flat-band.btc': () => 0.07,
  'band.window-scale-24h': () => 24,
  'reading.window': () => '24h',
  'correlation.interval': () => '5m',
  'correlation.minimumPairs': () => 36,
  'correlation.expectedPairs': () => 288,
  'retention.hot-ms': () => 1,
  'retention.cold-ms': () => 2,
  'chart.stride-7d': () => 12,
  'macro.carry-ms': () => 1,
  'macro.anchor-lookback-ms': () => 1,
  'bar.interval-ms': () => 300_000
} as const
const TEST_FUNCTION_REFS = {
  crossAssetLegDirection: () => undefined,
  resolveCrossAssetReading: () => undefined,
  analyzeCrossAssetHistory: () => undefined,
  crossAssetMacroCurves: () => undefined
}

afterEach(() => resetTraceabilityOwnersForTests())

it('resolves every policy reference the catalog names through the configured owner', () => {
  configureTraceabilityOwners({ policyRefs: TEST_POLICY_REFS, functionRefs: TEST_FUNCTION_REFS })
  for (const entry of traceabilityCatalog) {
    for (const ref of entry.formula.policyRefs) {
      expect(Object.hasOwn(TEST_POLICY_REFS, ref), `${entry.id} → ${ref}`).toBe(true)
    }
    const resolved = resolveTraceabilityPolicyRefs(entry)
    expect(Object.keys(resolved)).toEqual([...entry.formula.policyRefs])
    for (const [ref, value] of Object.entries(resolved)) {
      const usable = typeof value === 'number' ? Number.isFinite(value) : value.length > 0
      expect(usable, `${entry.id} → ${ref}`).toBe(true)
    }
  }
})

it('fails closed when owners are not configured instead of inventing values', () => {
  expect(() => resolveTraceabilityPolicyRefs(resolveTraceability('cross-market-reading')!)).toThrow(
    'traceability-owners-unconfigured'
  )
})

it('covers exactly the families this side owns, and every declared family is covered somewhere', () => {
  expect(traceabilityCatalog.map(entry => entry.id)).toEqual([...traceabilityFamiliesOwnedHere])
  for (const id of traceabilityFamiliesOwnedHere) {
    expect(traceabilityPolicy.families as readonly string[]).toContain(id)
  }
  expect(isTraceabilityFamilyOwnedHere('daily-rate-row')).toBe(false)
})

it('says "no record" for a family it does not have, rather than inventing one', () => {
  expect(resolveTraceability('moon-phase')).toBeUndefined()
  expect(resolveTraceability('daily-rate-row')).toBeUndefined()
})
