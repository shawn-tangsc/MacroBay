import { describe, expect, it, vi } from 'vitest'

import type { JobRuntime } from '@platform/jobs'
import type { ProductAgentToolHandlerRegistration } from '@platform/ai/product-tools/productAgentToolBootstrapContracts'
import { handleGetMarketAnalysisContext } from '@capabilities/market-watch'
import {
  configureCurrentCapabilityQueryDispatch,
  createCapabilityQueryDispatch
} from '@platform/ai/analysis-run/query/capabilityQueryDispatch'
import '../catalogs/analysisContextQuery'

import { assertCapabilityRegistration, registerIntelligenceAgentToolHandlers } from './handlerRegistry'

const jobRuntime = {} as JobRuntime

function registerAll(intelligenceModule: unknown = {}): Map<string, ProductAgentToolHandlerRegistration> {
  const registrations = new Map<string, ProductAgentToolHandlerRegistration>()
  registerIntelligenceAgentToolHandlers(
    (registration) => registrations.set(registration.handlerId, registration),
    {
      jobRuntime,
      intelligenceModule: intelligenceModule as never,
      macroCalendarOps: {} as never,
      crossAssetOps: {} as never
    }
  )
  return registrations
}

describe('intelligence agent handler registry', () => {
  it('only binds capability tool ports; all legacy product handlers are retired', () => {
    const registrations = registerAll()
    expect(registrations.size).toBe(0)
  })

  it('falls back to the platform AR query dispatch when no reader is injected', async () => {
    const sourceHealth = () => ({
      schemaVersion: 1, queryId: 'q', queryType: 'get_source_health' as const, asOf: '2026-09-25T08:30:00.000Z', servedAt: '2026-09-25T08:30:00.000Z', resultHash: 'h', scope: {}, timeWindow: { to: '2026-09-25T08:30:00.000Z' }, confidence: 0, caveats: [], sourceCoverage: [], evidenceRefs: [], data: { sources: [], summary: { freshCount: 0, staleCount: 0, failedCount: 0, pendingCount: 0, fixtureOnlyCount: 0, plannedCount: 0 } }
    })
    const queryFearGreedSnapshot = vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' }))
    const queryFundingRateHistory = vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' }))
    const queryCapitalConditionsSnapshot = vi.fn(async () => ({ state: 'empty' as const, asOf: '2026-09-25T08:30:00.000Z' }))
    const getSourceHealth = vi.fn(async () => sourceHealth())
    const ports = new Map<string, unknown>([
      ['sentiment', { queryFearGreedSnapshot }],
      ['derivatives', { funding: { queryFundingRateHistory } }],
      ['funds-ledger', { queryCapitalConditionsSnapshot }],
      ['intelligence', { getSourceHealth }]
    ])
    configureCurrentCapabilityQueryDispatch(createCapabilityQueryDispatch({
      get: <T,>(capabilityId: string) => ports.get(capabilityId) as T | undefined
    }))
    try {
      await expect(handleGetMarketAnalysisContext({ eventGroupId: 'mi-eg-test', asOf: '2026-09-25T08:30:00.000Z' }))
        .resolves.toMatchObject({ state: 'available', profileId: 'crypto-market-analysis-v1' })
      expect(queryFearGreedSnapshot).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
      expect(queryFundingRateHistory).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
      expect(queryCapitalConditionsSnapshot).toHaveBeenCalledWith({ asOf: '2026-09-25T08:30:00.000Z' })
    } finally {
      configureCurrentCapabilityQueryDispatch(undefined)
    }
  })

  it('refuses a capability that does not declare a handlerId', () => {
    expect(() => assertCapabilityRegistration({ id: 'unbound', handlerId: '' })).toThrow(
      /no handlerId/
    )
  })
})
