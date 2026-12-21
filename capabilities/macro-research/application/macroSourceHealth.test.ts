import { describe, expect, it } from 'vitest'

import type { IntelligenceSourceDefinition } from '@capabilities/data-sources'
import { macroResearchSourceEntries } from '../sources/entries'
import {
  DEFAULT_SOURCE_FRESHNESS_MS,
  isSourceStaleAsOf,
  readMacroReleaseCadence,
  resolveMacroFreshnessWindowMs
} from './macroSourceHealth'

const definitionOf = (sourceId: string): IntelligenceSourceDefinition => {
  const entry = macroResearchSourceEntries.find(candidate => candidate.sourceId === sourceId)
  if (entry?.catalog === undefined) throw new Error(`missing macro source entry: ${sourceId}`)
  return { sourceId: entry.sourceId, adapterConfig: entry.catalog.adapterConfig } as unknown as IntelligenceSourceDefinition
}

describe('macro source freshness', () => {
  it('uses macro cadence windows instead of the default 6h ticker rule', () => {
    const asOf = '2026-07-08T10:00:00.000Z'
    const adapterConfig = { requestMode: 'bls-series' }

    expect(isSourceStaleAsOf({
      sourceId: 'treasury-fiscal-data',
      adapterConfig,
      lastSuccessAt: '2026-07-07T10:00:00.000Z',
      asOf,
      defaultFreshnessMs: DEFAULT_SOURCE_FRESHNESS_MS
    })).toBe(false)

    expect(isSourceStaleAsOf({
      sourceId: 'treasury-fiscal-data',
      adapterConfig,
      lastSuccessAt: '2026-05-01T10:00:00.000Z',
      asOf,
      defaultFreshnessMs: DEFAULT_SOURCE_FRESHNESS_MS
    })).toBe(true)
  })

  it('returns per-source macro freshness windows from adapter config', () => {
    const bls = definitionOf('bls-economic-series')
    const fred = definitionOf('fred-rates-liquidity')
    expect(resolveMacroFreshnessWindowMs(bls.sourceId, bls.adapterConfig)).toBe(45 * 24 * 60 * 60 * 1000)
    expect(resolveMacroFreshnessWindowMs(fred.sourceId, fred.adapterConfig)).toBe(7 * 24 * 60 * 60 * 1000)
    expect(resolveMacroFreshnessWindowMs('coindesk-rss')).toBeUndefined()
  })

  it('honors adapterConfig freshness overrides', () => {
    const treasury = definitionOf('treasury-fiscal-data')
    expect(
      resolveMacroFreshnessWindowMs(treasury.sourceId, { ...treasury.adapterConfig, freshnessWindowMs: 3 * 24 * 60 * 60 * 1000 })
    ).toBe(3 * 24 * 60 * 60 * 1000)
  })

  it('marks macro sources stale only after their cadence window', () => {
    const asOf = '2026-07-08T10:00:00.000Z'
    const defaultFreshnessMs = 6 * 60 * 60 * 1000
    const bls = definitionOf('bls-economic-series')
    const fred = definitionOf('fred-rates-liquidity')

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
    expect(readMacroReleaseCadence(definitionOf('bls-economic-series'))).toBe('monthly')
    expect(readMacroReleaseCadence(definitionOf('treasury-fiscal-data'))).toBe('daily')
  })
})
