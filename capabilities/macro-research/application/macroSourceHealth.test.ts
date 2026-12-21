import { describe, expect, it } from 'vitest'

import { DEFAULT_SOURCE_FRESHNESS_MS, isSourceStaleAsOf } from './macroSourceHealth'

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
})
