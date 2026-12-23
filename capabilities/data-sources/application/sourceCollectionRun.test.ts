import { describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceAdapter } from '../adapters/sourceAdapter'
import type { AppendRawRecordInput } from '../schema/intelligenceRecord'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import type { SourceItemReader } from './sourceRegistryPorts'
import { EMPTY_SOURCE_COLLECTION_COUNTS, collectSourceOnce } from './sourceCollectionRun'

const definition = {
  sourceId: 'injected-feed',
  displayName: 'Injected Feed',
  displayNameZh: '注入源',
  sourceGroup: 'official-source',
  adapterType: 'rss-poller',
  executionMode: 'polling',
  authMode: 'none',
  category: 'macro',
  trustLevel: 'high',
  language: 'en',
  defaultCollectionPreset: 'balanced',
  defaultRetentionMode: 'balanced',
  defaultScopePolicy: 'all',
  supportsSentiment: true,
  supportsRunNow: true,
  supportsReplay: true,
  collectionOwner: 'adapter',
  sourceSpecificFields: [],
  visibility: 'visible',
  parserStrategy: 'custom-v1',
  adapterConfig: {},
  sourceKind: 'official-macro',
  applicabilityMode: 'global',
  focusMarkets: ['global-macro'],
  defaultEnabled: true
} as IntelligenceSourceDefinition

const sourceItems: SourceItemReader = {
  get: () => ({
    sourceId: definition.sourceId,
    providerId: 'site',
    displayName: definition.displayName,
    agents: [],
    panels: [],
    visibility: 'visible',
    collection: 'adapter',
    kind: 'feed',
    capabilities: { runNow: 'adapter', testConnection: false },
    readiness: 'live'
  }),
  all: () => []
}

describe('collectSourceOnce uses injected ports, not a global registry', () => {
  it('reads definition/adapter and queues the injected downstream job', async () => {
    const raw = { sourceId: definition.sourceId, externalId: 'a' } as AppendRawRecordInput
    const adapter = {
      adapterType: 'rss-poller',
      parserVersion: 'v1',
      supportedSourceIds: [definition.sourceId],
      collect: vi.fn(async () => [raw])
    } as unknown as IntelligenceSourceAdapter
    const recordSuccess = vi.fn(async () => undefined)
    const result = await collectSourceOnce({
      resolveDefinition: (id) => (id === definition.sourceId ? definition : undefined),
      getAdapter: (id) => (id === definition.sourceId ? adapter : undefined),
      sourceItems,
      queuedJobsForNewItems: ['namespace.normalize'],
      resolveProfile: async (sourceId) => ({
        profileId: `${sourceId}-profile`,
        sourceId,
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-18T00:00:00.000Z'
      }),
      appendRawRecord: () => true,
      recordSuccess,
      recordFailure: vi.fn(async () => undefined)
    }, { sourceId: definition.sourceId, runId: 'run-1' })

    expect(result.queuedJobs).toEqual(['namespace.normalize'])
    expect(result.counts).toEqual({ httpCalls: 0, fetchedBytes: 0, parsed: 1, appended: 1, duplicates: 0 })
    expect(recordSuccess).toHaveBeenCalledOnce()
  })

  it('never calls the injected reader for a retired path', async () => {
    const resolveDefinition = vi.fn()
    const result = await collectSourceOnce({
      resolveDefinition,
      getAdapter: vi.fn(),
      sourceItems,
      queuedJobsForNewItems: [],
      resolveProfile: vi.fn(),
      appendRawRecord: vi.fn(),
      recordSuccess: vi.fn(),
      recordFailure: vi.fn()
    }, { sourceId: 'defillama-stablecoins', runId: 'run-1' })
    expect(result).toEqual({ queuedJobs: [], counts: EMPTY_SOURCE_COLLECTION_COUNTS })
    expect(resolveDefinition).not.toHaveBeenCalled()
  })

  it('passes the injected raw-record lookup to adapters that filter known duplicates before details', async () => {
    const raw = { sourceId: definition.sourceId, externalId: 'a' } as AppendRawRecordInput
    const collect = vi.fn(async (input: { isKnownDuplicate?: (key: string) => boolean }) => {
      expect(input.isKnownDuplicate?.('x:article:1')).toBe(true)
      expect(input.isKnownDuplicate?.('x:article:2')).toBe(false)
      return [raw]
    })
    const adapter = {
      adapterType: 'rss-poller',
      parserVersion: 'v1',
      supportedSourceIds: [definition.sourceId],
      collect
    } as unknown as IntelligenceSourceAdapter
    const result = await collectSourceOnce({
      resolveDefinition: (id) => (id === definition.sourceId ? definition : undefined),
      getAdapter: (id) => (id === definition.sourceId ? adapter : undefined),
      sourceItems,
      queuedJobsForNewItems: [],
      resolveProfile: async (sourceId) => ({
        profileId: `${sourceId}-profile`,
        sourceId,
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-18T00:00:00.000Z'
      }),
      hasRawRecord: (_sourceId, sourceDedupeKey) => sourceDedupeKey === 'x:article:1',
      appendRawRecord: () => true,
      recordSuccess: vi.fn(async () => undefined),
      recordFailure: vi.fn(async () => undefined)
    }, { sourceId: definition.sourceId, runId: 'run-1' })
    expect(collect).toHaveBeenCalledOnce()
    expect(result.counts).toMatchObject({ parsed: 1, appended: 1, duplicates: 0 })
  })

  it('records partial failure in health/result while still appending records and queueing downstream jobs', async () => {
    const raw = { sourceId: definition.sourceId, externalId: 'a' } as AppendRawRecordInput
    const adapter = {
      adapterType: 'rss-poller',
      parserVersion: 'v1',
      supportedSourceIds: [definition.sourceId],
      collect: vi.fn(),
      collectDetailed: vi.fn(async () => ({
        records: [raw],
        partialFailure: {
          failedCount: 1,
          total: 2,
          message: 'X Articles partial failure: account 3178231: HTTP 404 while fetching x-articles.'
        }
      }))
    } as unknown as IntelligenceSourceAdapter
    const recordSuccess = vi.fn(async () => undefined)
    const recordFailure = vi.fn(async () => undefined)
    const recordPartialFailure = vi.fn(async () => undefined)
    const result = await collectSourceOnce({
      resolveDefinition: (id) => (id === definition.sourceId ? definition : undefined),
      getAdapter: (id) => (id === definition.sourceId ? adapter : undefined),
      sourceItems,
      queuedJobsForNewItems: ['namespace.normalize'],
      resolveProfile: async (sourceId) => ({
        profileId: `${sourceId}-profile`,
        sourceId,
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-18T00:00:00.000Z'
      }),
      appendRawRecord: () => true,
      recordSuccess,
      recordFailure,
      recordPartialFailure
    }, { sourceId: definition.sourceId, runId: 'run-1' })

    expect(result.reasonCode).toBe('partial-failure')
    expect(result.partialFailure).toMatchObject({ failedCount: 1, total: 2 })
    expect(result.reason).toContain('3178231')
    expect(result.counts).toMatchObject({ parsed: 1, appended: 1, duplicates: 0 })
    expect(result.queuedJobs).toEqual(['namespace.normalize'])
    expect(recordPartialFailure).toHaveBeenCalledWith(
      definition.sourceId,
      expect.any(Object),
      expect.any(String),
      expect.stringContaining('3178231')
    )
    expect(recordSuccess).not.toHaveBeenCalled()
    expect(recordFailure).not.toHaveBeenCalled()
  })

  it('falls back to recordFailure when a partial failure has no dedicated health recorder', async () => {
    const adapter = {
      adapterType: 'rss-poller',
      parserVersion: 'v1',
      supportedSourceIds: [definition.sourceId],
      collect: vi.fn(async () => []),
      collectDetailed: vi.fn(async () => ({
        records: [],
        partialFailure: { failedCount: 1, total: 2, message: 'account 3178231: HTTP 404' }
      }))
    } as unknown as IntelligenceSourceAdapter
    const recordSuccess = vi.fn(async () => undefined)
    const recordFailure = vi.fn(async () => undefined)
    const result = await collectSourceOnce({
      resolveDefinition: (id) => (id === definition.sourceId ? definition : undefined),
      getAdapter: (id) => (id === definition.sourceId ? adapter : undefined),
      sourceItems,
      queuedJobsForNewItems: [],
      resolveProfile: async (sourceId) => ({
        profileId: `${sourceId}-profile`,
        sourceId,
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-18T00:00:00.000Z'
      }),
      appendRawRecord: () => true,
      recordSuccess,
      recordFailure
    }, { sourceId: definition.sourceId, runId: 'run-1' })
    expect(result.reasonCode).toBe('partial-failure')
    expect(recordFailure).toHaveBeenCalledWith(definition.sourceId, 'account 3178231: HTTP 404')
    expect(recordSuccess).not.toHaveBeenCalled()
  })

  it('passes emptyIsNormal through and records success for a clean zero-new round', async () => {
    const adapter = {
      adapterType: 'rss-poller',
      parserVersion: 'v1',
      supportedSourceIds: [definition.sourceId],
      collect: vi.fn(async () => []),
      collectDetailed: vi.fn(async () => ({ records: [], emptyIsNormal: true }))
    } as unknown as IntelligenceSourceAdapter
    const recordSuccess = vi.fn(async () => undefined)
    const recordFailure = vi.fn(async () => undefined)
    const result = await collectSourceOnce({
      resolveDefinition: (id) => (id === definition.sourceId ? definition : undefined),
      getAdapter: (id) => (id === definition.sourceId ? adapter : undefined),
      sourceItems,
      queuedJobsForNewItems: [],
      resolveProfile: async (sourceId) => ({
        profileId: `${sourceId}-profile`,
        sourceId,
        enabled: true,
        collectionPreset: 'balanced',
        scopePolicy: 'all',
        rawArchiveEnabled: true,
        retentionMode: 'balanced',
        autoReplayAfterParserUpgrade: true,
        updatedAt: '2026-12-18T00:00:00.000Z'
      }),
      appendRawRecord: () => true,
      recordSuccess,
      recordFailure
    }, { sourceId: definition.sourceId, runId: 'run-1' })

    expect(result.reasonCode).toBeUndefined()
    expect(result.emptyIsNormal).toBe(true)
    expect(result.counts).toMatchObject({ parsed: 0, appended: 0, duplicates: 0 })
    expect(recordSuccess).toHaveBeenCalledOnce()
    expect(recordFailure).not.toHaveBeenCalled()
  })
})
