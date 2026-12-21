import { afterEach, describe, expect, it, vi } from 'vitest'

import { ProductToolGuardError } from '@platform/ai/product-tools/capabilityTypes'

import {
  handleGetEvidenceExcerptTool,
  handleGetSourceHealthTool,
  handleQueryImpactTimelineTool,
  handleQueryRelatedEventsTool,
  setIntelligenceQueryToolsPort
} from './intelligenceQueryTools'
import {
  handleGetDailyPulseTool,
  handleGetIntelligenceTimelineTool,
  handleGetLatestConclusionTool,
  setIntelligenceReadToolsPort
} from './intelligenceReadTools'
import {
  handleDescribeIntelligenceCapabilitiesTool,
  setIntelligenceCapabilitiesCatalogPort
} from './describeCapabilitiesTool'

const guardedRejection = (promise: Promise<unknown>) => promise.catch((caught: unknown) => caught)

afterEach(() => {
  setIntelligenceQueryToolsPort(undefined)
  setIntelligenceReadToolsPort(undefined)
  setIntelligenceCapabilitiesCatalogPort(undefined)
})

describe('intelligence query tools', () => {
  it('delegates the four query reads to the bound port and returns its envelope untouched', async () => {
    const port = {
      queryRelatedEvents: vi.fn(async (input: unknown) => ({ queryType: 'query_related_events', input })),
      queryImpactTimeline: vi.fn(async (input: unknown) => ({ queryType: 'query_impact_timeline', input })),
      getEvidenceExcerpt: vi.fn(async (input: unknown) => ({ queryType: 'get_evidence_excerpt', input })),
      getSourceHealth: vi.fn(async (input: unknown) => ({ queryType: 'get_source_health', input }))
    }
    setIntelligenceQueryToolsPort(port)
    const asOf = '2026-12-21T00:00:00.000Z'

    await expect(handleQueryRelatedEventsTool({ asOf })).resolves.toEqual({
      queryType: 'query_related_events', input: { asOf }
    })
    await expect(handleQueryImpactTimelineTool({ asOf })).resolves.toEqual({
      queryType: 'query_impact_timeline', input: { asOf }
    })
    await expect(handleGetEvidenceExcerptTool({ asOf, itemId: 'item-1' })).resolves.toEqual({
      queryType: 'get_evidence_excerpt', input: { asOf, itemId: 'item-1' }
    })
    await expect(handleGetSourceHealthTool({ asOf })).resolves.toEqual({
      queryType: 'get_source_health', input: { asOf }
    })
    expect(port.getEvidenceExcerpt).toHaveBeenCalledWith({ asOf, itemId: 'item-1' })
  })

  it('rejects an input that violates the schema before touching the port', async () => {
    const port = {
      queryRelatedEvents: vi.fn(async () => ({})),
      queryImpactTimeline: vi.fn(async () => ({})),
      getEvidenceExcerpt: vi.fn(async () => ({})),
      getSourceHealth: vi.fn(async () => ({}))
    }
    setIntelligenceQueryToolsPort(port)

    const missing = await guardedRejection(handleQueryRelatedEventsTool({}))
    expect(missing).toBeInstanceOf(ProductToolGuardError)
    expect((missing as ProductToolGuardError).code).toBe('missing-property')

    const extra = await guardedRejection(handleQueryImpactTimelineTool({ asOf: '2026-12-21T00:00:00.000Z', surprise: true }))
    expect(extra).toBeInstanceOf(ProductToolGuardError)
    expect((extra as ProductToolGuardError).code).toBe('unexpected-property')
    expect(port.queryRelatedEvents).not.toHaveBeenCalled()
    expect(port.queryImpactTimeline).not.toHaveBeenCalled()
  })

  it('fails closed with a named error when the query port is not wired', async () => {
    setIntelligenceQueryToolsPort(undefined)
    const error = await guardedRejection(handleGetSourceHealthTool({ asOf: '2026-12-21T00:00:00.000Z' }))
    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as Error).message).toBe('intelligence-query-tools-not-wired')
  })
})

describe('intelligence read tools', () => {
  it('delegates timeline, latest conclusion and daily pulse to the bound port', async () => {
    const port = {
      getIntelligenceTimeline: vi.fn(async (input: unknown) => ({ state: 'empty', input })),
      getLatestConclusion: vi.fn(async (input: unknown) => ({ state: 'empty', input })),
      getDailyPulse: vi.fn(async (input: unknown) => ({ state: 'available', input }))
    }
    setIntelligenceReadToolsPort(port)
    const asOf = '2026-12-21T00:00:00.000Z'

    await expect(handleGetIntelligenceTimelineTool({ view: 'workspace', limit: 5 })).resolves.toEqual({
      state: 'empty', input: { view: 'workspace', limit: 5 }
    })
    await expect(handleGetLatestConclusionTool({ asOf })).resolves.toEqual({ state: 'empty', input: { asOf } })
    await expect(handleGetDailyPulseTool({ asOf })).resolves.toEqual({ state: 'available', input: { asOf } })
    expect(port.getDailyPulse).toHaveBeenCalledWith({ asOf })
  })

  it('fails closed with a named error when the read port is not wired or input is invalid', async () => {
    setIntelligenceReadToolsPort(undefined)
    const unbound = await guardedRejection(handleGetDailyPulseTool({ asOf: '2026-12-21T00:00:00.000Z' }))
    expect(unbound).toBeInstanceOf(ProductToolGuardError)
    expect((unbound as Error).message).toBe('intelligence-read-tools-not-wired')

    setIntelligenceReadToolsPort({
      getIntelligenceTimeline: vi.fn(async () => ({})),
      getLatestConclusion: vi.fn(async () => ({})),
      getDailyPulse: vi.fn(async () => ({}))
    })
    const invalid = await guardedRejection(handleGetLatestConclusionTool({ asOf: 1 }))
    expect(invalid).toBeInstanceOf(ProductToolGuardError)
    expect((invalid as ProductToolGuardError).code).toBe('type-mismatch')
  })
})

describe('describe_intelligence_capabilities', () => {
  const capability = (id: string, domain: string, required: string[]) => ({
    id,
    domain,
    kind: 'read',
    title: { 'zh-CN': `中文${id}`, 'en-US': `English ${id}` },
    description: '描述',
    inputSchema: { type: 'object', additionalProperties: false, required, properties: Object.fromEntries(required.map((field) => [field, { type: 'string' }])) },
    outputSchema: { type: 'object' },
    handlerId: `market-intelligence.${id}`,
    timeoutMs: 5_000,
    maxOutputBytes: 64 * 1024
  })

  it('groups the bound catalog by domain, filters, and localizes titles', async () => {
    setIntelligenceCapabilitiesCatalogPort({
      getAppLanguage: async () => 'en-US',
      domainOrder: ['query', 'source-config', 'calendar', 'translation', 'cross-asset', 'operations'],
      capabilities: () => [
        capability('get_daily_pulse', 'query', ['asOf']),
        capability('get_operations_health', 'operations', []),
        capability('describe_intelligence_capabilities', 'operations', [])
      ] as never
    })

    const result = (await handleDescribeIntelligenceCapabilitiesTool({ domain: 'operations' })) as {
      state: string
      domains: Array<{ domain: string; capabilities: Array<{ id: string; title: string; requiredFields: string[] }> }>
    }

    expect(result.state).toBe('available')
    expect(result.domains).toHaveLength(1)
    expect(result.domains[0].domain).toBe('operations')
    expect(result.domains[0].capabilities.map((entry) => entry.id)).toEqual([
      'get_operations_health',
      'describe_intelligence_capabilities'
    ])
    expect(result.domains[0].capabilities[0].title).toBe('English get_operations_health')
    expect(result.domains[0].capabilities[0].requiredFields).toEqual([])

    const all = (await handleDescribeIntelligenceCapabilitiesTool({})) as {
      domains: Array<{ capabilities: Array<{ id: string; requiredFields: string[] }> }>
    }
    expect(all.domains[0].capabilities[0].requiredFields).toEqual(['asOf'])
  })

  it('rejects an unsupported discovery domain through the input guard', async () => {
    setIntelligenceCapabilitiesCatalogPort({
      getAppLanguage: async () => 'zh-CN',
      domainOrder: ['query'],
      capabilities: () => []
    })
    const error = await guardedRejection(handleDescribeIntelligenceCapabilitiesTool({ domain: 'nope' }))
    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as ProductToolGuardError).code).toBe('invalid-enum')
  })

  it('fails closed when the catalog port is not wired', async () => {
    setIntelligenceCapabilitiesCatalogPort(undefined)
    const error = await guardedRejection(handleDescribeIntelligenceCapabilitiesTool({}))
    expect(error).toBeInstanceOf(ProductToolGuardError)
    expect((error as Error).message).toBe('intelligence-capabilities-catalog-not-wired')
  })
})
