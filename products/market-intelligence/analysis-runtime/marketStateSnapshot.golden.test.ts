import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { CapabilityRuntimePorts } from '@platform/capability-registry/runtimePorts'
import {
  buildMarketStateSnapshot,
  configureMarketWatchRuntime,
  createMacroMarketStore,
  macroMarketStoragePolicy,
  marketWatchReadPorts
} from '@capabilities/market-watch'
import { buildMarketAnalysisContext } from '../public-query/marketAnalysisContextQuery'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-20T00:00:00.000Z'
const calendarUnavailable = { state: 'unavailable', failureCode: 'query-unavailable' } as never
const tempDirs: string[] = []

function unifiedPorts(dataDir: string): CapabilityRuntimePorts {
  const jobRuntime = new Proxy(
    { listSchedules: () => [], listRuns: () => [] },
    { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? vi.fn(async () => undefined) }
  )
  return {
    productId: 'market-intelligence',
    dataDir,
    now: () => AS_OF,
    newId: () => 'golden-1',
    jobRuntime,
    platformFetch: async () => { throw new Error('offline-in-test') },
    getNetworkSettings: async () => ({}),
    getTimeZone: () => 'UTC',
    ipc: { register: () => undefined },
    notifications: { submit: async () => ({ accepted: true }) },
    readPorts: {
      get: (capabilityId: string) => {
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
        if (capabilityId === 'event-watch') {
          return { queryMarketCalendarMonth: () => calendarUnavailable }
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

const service = {
  queryCapitalConditionsSnapshot: async () => ({ state: 'unavailable' }),
  queryFearGreedSnapshot: async () => ({ state: 'unavailable' }),
  queryFundingRateHistory: async () => ({ state: 'unavailable' }),
  queryOpenInterestHistory: async () => ({ state: 'unavailable' }),
  queryCrossAssetSnapshot: (input: Parameters<typeof marketWatchReadPorts.queryCrossAssetSnapshot>[0]) =>
    marketWatchReadPorts.queryCrossAssetSnapshot(input),
  queryMacroMarketSnapshot: () => marketWatchReadPorts.queryMacroMarketSnapshot(),
  queryMarketCalendarMonth: () => calendarUnavailable,
  queryMarketDivergence: async () => ({ state: 'unavailable' }) as never,
  getSourceHealth: async () => undefined
} as never

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('market-state snapshot golden (same run vs product context)', () => {
  it('matches the product snapshot facts, evidence refs and missing domains for the same read fixture', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'mw-product-golden-'))
    tempDirs.push(dataDir)
    const at = Date.parse(AS_OF)
    const store = createMacroMarketStore(join(dataDir, macroMarketStoragePolicy.fileName))
    try {
      store.append([
        { series: 'dxy-real', atMs: at - 86_400_000, value: 100, observedAtMs: at - 86_400_000 },
        { series: 'dxy-real', atMs: at, value: 104.2, observedAtMs: at },
        { series: 'xau-usd', atMs: at - 7 * 86_400_000, value: 2000, observedAtMs: at - 7 * 86_400_000 },
        { series: 'xau-usd', atMs: at - 86_400_000, value: 2500, observedAtMs: at - 86_400_000 },
        { series: 'xau-usd', atMs: at, value: 2650, observedAtMs: at }
      ])
    } finally {
      store.close()
    }
    configureMarketWatchRuntime(unifiedPorts(dataDir))
    const product = await buildMarketAnalysisContext({ eventGroupId: 'mi-eg-golden', asOf: AS_OF }, service)
    expect(product.state).toBe('available')
    if (product.state !== 'available') return
    const capability = await buildMarketStateSnapshot({
      run: { eventGroupId: 'mi-eg-golden', triggerKey: 'signal.market-state.sharp-move-btc', analysisKind: 'market' } as never,
      now: AS_OF,
      timeZone: 'Asia/Shanghai'
    })
    expect(capability.facts).toEqual(product.facts)
    expect(capability.evidenceRefs).toEqual(product.evidenceRefs)
    expect(capability.missingDomains).toEqual(product.missingDomains)
    expect(capability.profileId).toBe(product.profileId)
    expect(capability.asOf).toBe(product.asOf)
    expect(capability.dataCutoff).toBe(product.dataCutoff)
    // 资金/来源健康域由反向依赖的能力与产品装配负责；本能力快照只声明自己读不到的缺口。
    expect(product.caveats.filter(caveat => !capability.caveats.includes(caveat)).sort())
      .toEqual(['futures-crowding-not-configured', 'source-health-unavailable'])
  })
})
