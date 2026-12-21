import { describe, expect, it } from 'vitest'

import { getIntelligenceSourceDefinition } from '@capabilities/data-sources/browser'
import './sourceRegistryConfiguration.ts'
import { isSourceStaleAsOf, readMacroReleaseCadence, resolveMacroFreshnessWindowMs } from '@capabilities/macro-research'

describe('macroSourceHealth', () => {
  it('returns per-source macro freshness windows from adapter config', () => {
    const bls = getIntelligenceSourceDefinition('bls-economic-series')!
    const fred = getIntelligenceSourceDefinition('fred-rates-liquidity')!
    expect(resolveMacroFreshnessWindowMs(bls.sourceId, bls.adapterConfig)).toBe(45 * 24 * 60 * 60 * 1000)
    expect(resolveMacroFreshnessWindowMs(fred.sourceId, fred.adapterConfig)).toBe(7 * 24 * 60 * 60 * 1000)
    expect(resolveMacroFreshnessWindowMs('coindesk-rss')).toBeUndefined()
  })

  it('honors adapterConfig freshness overrides', () => {
    const treasury = getIntelligenceSourceDefinition('treasury-fiscal-data')!
    expect(
      resolveMacroFreshnessWindowMs(treasury.sourceId, { ...treasury.adapterConfig, freshnessWindowMs: 3 * 24 * 60 * 60 * 1000 })
    ).toBe(3 * 24 * 60 * 60 * 1000)
  })

  it('marks macro sources stale only after their cadence window', () => {
    const asOf = '2026-07-08T10:00:00.000Z'
    const defaultFreshnessMs = 6 * 60 * 60 * 1000
    const bls = getIntelligenceSourceDefinition('bls-economic-series')!
    const fred = getIntelligenceSourceDefinition('fred-rates-liquidity')!

    expect(
      isSourceStaleAsOf({
        sourceId: bls.sourceId,
        adapterConfig: bls.adapterConfig,
        lastSuccessAt: '2026-06-20T10:00:00.000Z',
        asOf,
        defaultFreshnessMs
      })
    ).toBe(false)

    expect(
      isSourceStaleAsOf({
        sourceId: fred.sourceId,
        adapterConfig: fred.adapterConfig,
        lastSuccessAt: '2026-06-20T10:00:00.000Z',
        asOf,
        defaultFreshnessMs
      })
    ).toBe(true)
  })

  it('reads macro release cadence from source definitions', () => {
    const bls = getIntelligenceSourceDefinition('bls-economic-series')!
    const treasury = getIntelligenceSourceDefinition('treasury-fiscal-data')!

    expect(readMacroReleaseCadence(bls)).toBe('monthly')
    expect(readMacroReleaseCadence(treasury)).toBe('daily')
  })
})
