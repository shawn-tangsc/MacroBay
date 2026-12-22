import { describe, expect, it } from 'vitest'

import type { RuntimeStateRecord } from '@platform/jobs'

import {
  buildSourceCoverageAsOf,
  MARKET_INTELLIGENCE_QUERY_CAVEATS,
  summarizeSourceCoverage,
  type SourceCoverageDefinition,
  type SourceCoverageItem,
  type SourceCoveragePolicy
} from './sourceCoverageAsOf'

const HOUR = 60 * 60 * 1000

const policy: SourceCoveragePolicy = {
  isSourceStale: ({ lastSuccessAt, asOf }) => Date.parse(asOf) - Date.parse(lastSuccessAt) > 6 * HOUR,
  isRetiredSource: (sourceId) => sourceId === 'retired-source'
}

function definition(overrides: Partial<SourceCoverageDefinition> = {}): SourceCoverageDefinition {
  return {
    sourceId: 'binance-announcements',
    sourceGroup: 'exchange-announcement',
    sourceKind: 'exchange-announcement',
    readiness: 'live',
    ...overrides
  }
}

function runtimeState(overrides: Partial<RuntimeStateRecord> = {}): RuntimeStateRecord {
  return {
    owner: 'product',
    productId: 'market-intelligence',
    resourceId: 'binance-announcements',
    status: 'idle',
    consecutiveFailures: 0,
    updatedAt: '2026-07-08T09:00:00.000Z',
    lastSuccessAt: '2026-07-08T09:00:00.000Z',
    ...overrides
  }
}

describe('sourceCoverageAsOf', () => {
  const asOf = '2026-07-08T10:00:00.000Z'

  it('marks live sources fresh when latest success is before asOf and recent', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition()],
      runtimeStates: [runtimeState()],
      items: [],
      asOf
    }, policy)
    expect(coverage[0]?.productionState).toBe('fresh')
  })

  it('marks sources stale when latest success is too old relative to asOf', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition()],
      runtimeStates: [
        runtimeState({
          lastSuccessAt: '2026-07-07T00:00:00.000Z',
          updatedAt: '2026-07-07T00:00:00.000Z'
        })
      ],
      items: [],
      asOf
    }, policy)
    expect(coverage[0]?.productionState).toBe('stale')
    expect(coverage[0]?.caveats).toContain(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceStale)
  })

  it('uses failures visible before asOf and ignores health updated after asOf', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition()],
      runtimeStates: [
        runtimeState({
          lastSuccessAt: '2026-07-08T09:00:00.000Z',
          lastFailureAt: '2026-07-08T09:30:00.000Z',
          updatedAt: '2026-07-08T11:00:00.000Z',
          status: 'failed',
          consecutiveFailures: 2
        })
      ],
      items: [],
      asOf
    }, policy)
    expect(coverage[0]?.productionState).toBe('failed')
    expect(coverage[0]?.caveats).toContain(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceFailedBeforeAsOf)
    expect(coverage[0]?.caveats).toContain(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceStale)
  })

  it('marks fixture-ready and planned sources appropriately', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [
        definition({ sourceId: 'fixture-source', readiness: 'fixture-ready' }),
        definition({ sourceId: 'planned-source', readiness: 'planned' })
      ],
      runtimeStates: [],
      items: [],
      asOf
    }, policy)
    expect(coverage.find((entry) => entry.sourceId === 'fixture-source')?.productionState).toBe('fixture-only')
    expect(coverage.find((entry) => entry.sourceId === 'planned-source')?.productionState).toBe('planned')
  })

  it('tracks latest visible item timestamp per source', () => {
    const items: SourceCoverageItem[] = [
      { sourceId: 'binance-announcements', detectedAt: '2026-07-08T09:30:00.000Z' }
    ]
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition()],
      runtimeStates: [runtimeState()],
      items,
      asOf
    }, policy)
    expect(coverage[0]?.latestVisibleItemAt).toBe('2026-07-08T09:30:00.000Z')
  })

  it('filters retired sources through the injected policy', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition({ sourceId: 'retired-source' }), definition()],
      runtimeStates: [],
      items: [],
      asOf
    }, policy)
    expect(coverage.map((entry) => entry.sourceId)).toEqual(['binance-announcements'])
  })

  it('summarizes production states', () => {
    const coverage = buildSourceCoverageAsOf({
      definitions: [definition(), definition({ sourceId: 'planned-source', readiness: 'planned' })],
      runtimeStates: [runtimeState()],
      items: [],
      asOf
    }, policy)
    expect(summarizeSourceCoverage(coverage)).toMatchObject({ freshCount: 1, plannedCount: 1 })
  })
})
