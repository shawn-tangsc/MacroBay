import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'

import { handleGetMarketAnalysisContext } from '@capabilities/market-watch'
import { registerIntelligenceProductTools } from './registerIntelligenceProductTools'

function registerWith(service: unknown): void {
  registerIntelligenceProductTools(
    () => undefined,
    {} as JobRuntime,
    { publicQueryService: service } as never
  )
}

function sourceHealth() {
  return {
    schemaVersion: 1, queryId: 'q', queryType: 'get_source_health' as const, asOf: '2026-09-25T08:30:00.000Z', servedAt: '2026-09-25T08:30:00.000Z', resultHash: 'h', scope: {}, timeWindow: { to: '2026-09-25T08:30:00.000Z' }, confidence: 0, caveats: [], sourceCoverage: [], evidenceRefs: [], data: { sources: [], summary: { freshCount: 0, staleCount: 0, failedCount: 0, pendingCount: 0, fixtureOnlyCount: 0, plannedCount: 0 } } }
}

describe('market analysis context tool binding', () => {
  it('binds the capability context handler to the public query service', async () => {
    const service = {
      queryFearGreedSnapshot: vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' })),
      queryFundingRateHistory: vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' })),
      queryCapitalConditionsSnapshot: vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' })),
      getSourceHealth: vi.fn(async () => sourceHealth())
    }
    registerWith(service)

    await expect(handleGetMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: '2026-09-25T08:30:00.000Z' }))
      .resolves.toMatchObject({ state: 'available', profileId: 'crypto-market-analysis-v1' })
    expect(service.queryFearGreedSnapshot).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
    expect(service.queryFundingRateHistory).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
    expect(service.queryCapitalConditionsSnapshot).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
  })
})
