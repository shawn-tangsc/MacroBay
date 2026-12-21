import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { macroMarketSnapshotPublicPolicy } from '@capabilities/market-watch/browser'
import { marketWatchReadPorts } from '../public-query/marketWatchReadPorts'
import {
  buildMarketStateSnapshot,
  configureMarketWatchAnalysisPorts,
  configureMarketWatchRuntime,
  type MarketStateAnalysisPorts
} from './marketStateSnapshot'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-20T00:00:00.000Z'

function unifiedPorts(dataDir: string, onCalendar: (input: unknown) => unknown): CapabilityRuntimePorts {
  const jobRuntime = new Proxy(
    { listSchedules: () => [], listRuns: () => [] },
    { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? vi.fn(async () => undefined) }
  )
  return {
    productId: 'market-intelligence',
    dataDir,
    now: () => AS_OF,
    newId: () => 'id-1',
    jobRuntime,
    platformFetch: async () => { throw new Error('offline-in-test') },
    getNetworkSettings: async () => ({}),
    getTimeZone: () => 'UTC',
    ipc: { register: () => undefined },
    notifications: { submit: async () => ({ accepted: true }) },
    readPorts: {
      get: (capabilityId: string) => {
        if (capabilityId === 'event-watch') return { queryMarketCalendarMonth: onCalendar }
        if (capabilityId === 'data-sources') {
          return {
            crossAssetProfiles: {
              getProfile: async () => undefined,
              resolveProfile: async (sourceId: string) => ({ sourceId, enabled: false, credentialRef: null })
            },
            sourceCredentials: { getByRef: async () => null },
            requestGovernanceQueue: { enqueue: async () => undefined, close: () => undefined }
          }
        }
        if (capabilityId === 'briefing') return { installBriefBackfill: () => undefined }
        return undefined
      }
    },
    analysisRepository: {
      getEventGroup: () => undefined,
      listRuns: () => [],
      listEventGroups: () => [],
      appendEventGroup: () => undefined,
      latestQueuedReadingScenarioIndex: () => undefined
    } as never
  } as unknown as CapabilityRuntimePorts
}

function run(): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'market-state', authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.market-state.sharp-move-btc', idempotencyKey: 'idem', status: 'queued',
    attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'v1',
    promptVersion: 'market-state-v1', skillVersion: 'market-state-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: AS_OF, startedAt: null, completedAt: null
  }
}

function runtime(): MarketStateAnalysisPorts {
  return {
    now: () => AS_OF,
    idFactory: () => 'mi-es-market-state-1',
    schemaVersion: 3,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1',
    reads: {
      queryCrossAssetSnapshot: async () => undefined,
      queryMacroMarketSnapshot: () => ({
        state: 'available',
        asOf: AS_OF,
        readings: [
          {
            seriesId: macroMarketSnapshotPublicPolicy.dollarIndexPreference[0]!,
            level: 104.2,
            atMs: Date.parse(AS_OF),
            returns: { '24h': 0.42 }
          },
          {
            seriesId: macroMarketSnapshotPublicPolicy.series.gold,
            level: 2_650,
            atMs: Date.parse(AS_OF),
            returns: { '24h': 0.8, '7d': 2.1 }
          }
        ],
        caveats: []
      }),
      queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' } as never)
    }
  }
}

afterEach(() => configureMarketWatchRuntime(undefined))

describe('buildMarketStateSnapshot', () => {
  it('accepts unified CapabilityRuntimePorts and reads the calendar through ports.readPorts', async () => {
    const calls: unknown[] = []
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-unified-snapshot-'))
    try {
      const ports = unifiedPorts(dataDir, (input: unknown) => {
        calls.push(input)
        return { state: 'unavailable', failureCode: 'query-unavailable' }
      })
      configureMarketWatchRuntime(ports)
      const snapshot = await buildMarketStateSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })
      expect(marketWatchReadPorts.retentionStores().macroStore).toBeDefined()
      expect(marketWatchReadPorts.retentionStores().crossAssetStore).toBeDefined()
      await expect(marketWatchReadPorts.queryModuleSignals({ asOf: AS_OF })).resolves.toBeInstanceOf(Array)

      expect(calls).toEqual([{ month: '2026-12', asOf: AS_OF, includeEstimates: true, locale: 'zh' }])
      expect(snapshot.schemaVersion).toBe(3)
      expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')
      expect(snapshot.createdAt).toBe(AS_OF)
      expect(snapshot.caveats).toEqual(expect.arrayContaining(['macro-calendar-unavailable', 'query-unavailable']))
    } finally {
      configureMarketWatchRuntime(undefined)
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('throws a named error when the read runtime is not configured', async () => {
    await expect(buildMarketStateSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' }))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
  })

  it('assembles the market-state facts from its own public reads and hashes them with the platform rule', async () => {
    configureMarketWatchAnalysisPorts(runtime())
    const snapshot = await buildMarketStateSnapshot({ run: run(), now: AS_OF, timeZone: 'Asia/Shanghai' })
    expect(snapshot.id).toBe('mi-es-market-state-1')
    expect(snapshot.eventGroupId).toBe('mi-eg-1')
    expect(snapshot.asOf).toBe(AS_OF)
    expect(snapshot.profileId).toBe('crypto-market-analysis-v1')
    expect(snapshot.policyVersion).toBe('cryptoMarketAnalysisTriggerPolicy.v1')

    const macro = snapshot.facts.filter(entry => entry.domain === 'macro')
    expect(macro.find(entry => entry.metric === 'dollar-index-level')?.value).toBe(104.2)
    expect(macro.find(entry => entry.metric === 'dollar-index-return-24h')?.value).toBe(0.42)
    expect(macro.find(entry => entry.metric === 'gold-price-usd-oz')?.value).toBe(2_650)
    expect(macro.find(entry => entry.metric === 'gold-return-7d')?.value).toBe(2.1)
    expect(macro.every(entry => entry.evidenceRefId !== null)).toBe(true)
    expect(snapshot.missingDomains).toEqual(['capital', 'sentiment', 'funding', 'cross-asset'])
    expect(snapshot.caveats).toEqual(expect.arrayContaining(['query-unavailable', 'macro-calendar-unavailable']))
    expect([...snapshot.facts]).toEqual([...snapshot.facts].sort((a, b) =>
      ['macro', 'cross-asset', 'capital', 'sentiment', 'funding'].indexOf(a.domain)
      - ['macro', 'cross-asset', 'capital', 'sentiment', 'funding'].indexOf(b.domain)
      || (b.observedAt ?? '').localeCompare(a.observedAt ?? '')
      || a.factId.localeCompare(b.factId)))
    expect(snapshot.snapshotHash).toBe(buildAnalysisSnapshotHash({
      profileId: snapshot.profileId,
      asOf: snapshot.asOf,
      dataCutoff: snapshot.dataCutoff,
      facts: snapshot.facts,
      missingDomains: snapshot.missingDomains,
      caveats: snapshot.caveats,
      evidenceRefs: snapshot.evidenceRefs
    }))
  })
})
