import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { SYNC_RUN_IPC_METHODS } from '../contracts/syncRunRecords'
import { DATA_SOURCES_IPC_METHODS } from '../contracts/ipcMethods'
import {
  INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
  INTELLIGENCE_COLLECT_SOURCE_JOB,
  INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
  INTELLIGENCE_PARQUET_EXPORT_JOB,
  INTELLIGENCE_PURGE_JOB,
  INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
  INTELLIGENCE_REINDEX_JOB,
  INTELLIGENCE_REPLAY_WINDOW_JOB,
  INTELLIGENCE_TRANSLATE_ITEMS_JOB
} from '../contracts/jobIds'
import { createSyncAuditStore } from '../audit/syncAuditStore'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import {
  configureDataSourcesServicePorts,
  configureDataSourcesRuntime,
  dataSourcesReadPorts,
  dataSourcesRuntime,
  dataSourcesRuntimeConfigured,
  withDataSourcesSyncAudit
} from './dataSourcesRuntime'
import { configureSourceRegistry } from './sourceRegistry'
import type { SourceDefinition } from './providerRegistryTypes'
import { resetProductRunTerminalListenersForTest, runTerminalListeners } from '@platform/desktop/main/runTerminalFanOut'

const injectedCatalogEntry: IntelligenceSourceDefinition = {
  sourceId: 'injected-test-source',
  displayName: 'Injected test source',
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
  parserStrategy: 'injected-v1',
  adapterConfig: {},
  sourceKind: 'official-macro',
  applicabilityMode: 'global',
  focusMarkets: ['global-macro']
}

const injectedSource: SourceDefinition = {
  sourceId: injectedCatalogEntry.sourceId,
  providerId: 'binance',
  displayName: injectedCatalogEntry.displayName,
  agents: ['crypto'],
  purposes: ['dashboard'],
  panels: ['dashboard'],
  visibility: 'visible',
  collection: 'adapter',
  kind: 'feed',
  capabilities: { runNow: 'adapter', testConnection: false },
  readiness: 'live'
}

const calendarOfficialFeeds = {
  officialSourceIds: () => ['injected-test-source'],
  availability: () => ({ state: 'enabled' as const })
}

beforeEach(() => {
  configureSourceRegistry({
    sourceCatalogEntries: [injectedCatalogEntry],
    providerSourceItems: { binance: [injectedSource] }
  })
})

afterEach(() => {
  configureDataSourcesRuntime(undefined)
  resetProductRunTerminalListenersForTest()
})

function ports(productId: string, calendarFeeds: typeof calendarOfficialFeeds | undefined = undefined) {
  return {
    productId,
    ...(calendarFeeds === undefined
      ? {}
      : {
          readPorts: {
            get: <T = unknown>(capabilityId: string): T | undefined => (
              capabilityId === 'event-watch' ? { calendarOfficialFeeds: calendarFeeds } as T : undefined
            )
          }
        })
  }
}

describe('data-sources runtime configuration', () => {
  it('reports unconfigured before configure and after reset', () => {
    expect(dataSourcesRuntimeConfigured()).toBe(false)
    expect(() => dataSourcesRuntime()).toThrow('data-sources: runtime-not-configured')
  })

  it('wires the injected source registry, readers, projection input and source services', () => {
    configureDataSourcesRuntime(ports('fixture-product', calendarOfficialFeeds))
    expect(dataSourcesRuntimeConfigured()).toBe(true)
    const runtime = dataSourcesRuntime()
    expect(runtime.productId).toBe('fixture-product')
    expect(runtime.providerRegistry.getSource('injected-test-source')).toMatchObject({
      providerId: 'binance',
      displayName: 'Injected test source'
    })
    expect(runtime.readers.catalog.get('injected-test-source')?.sourceId).toBe('injected-test-source')
    expect(runtime.readers.sourceItems.all().map((source) => source.sourceId)).toEqual(['injected-test-source'])

    const projection = runtime.projectionInput()
    expect(projection.sources.map((source) => source.sourceId)).toEqual(['injected-test-source'])
    expect(projection.collectionOwnerBySourceId).toEqual({ 'injected-test-source': 'adapter' })
    expect(projection.calendarOfficialFeeds).toBe(calendarOfficialFeeds)
    const binanceSite = projection.sites.find((site) => (site as { providerId?: string }).providerId === 'binance')
    expect(binanceSite).toBeDefined()
    expect(binanceSite).not.toHaveProperty('sources')

    // 默认读口注册进通用服务：不传 reader 的 settingsView 读到注入的源。
    expect(runtime.services.settingsView().counts.total).toBe(1)
  })

  it('wires the intelligence data-changed emitter once per product from configure', () => {
    resetProductRunTerminalListenersForTest()
    configureDataSourcesRuntime(ports('fixture-product'))
    configureDataSourcesRuntime(ports('fixture-product'))
    expect(runTerminalListeners()).toHaveLength(1)
    // 平台监听表被测试工具清空后，下一次 configure 会重新挂上（幂等不是「再也不挂」）。
    resetProductRunTerminalListenersForTest()
    configureDataSourcesRuntime(ports('fixture-product'))
    expect(runTerminalListeners()).toHaveLength(1)
  })

  it('defaults source job ownership to empty when none is injected', () => {
    configureDataSourcesRuntime(ports('fixture-product'))
    const runtime = dataSourcesRuntime()
    expect(runtime.sourceJobIds({ sourceId: 'some-source', kind: 'feed', collection: 'adapter' }))
      .toEqual(['market-intelligence.collect:some-source'])
  })

  it('exposes source profiles, credentials and the request governance queue on its read port', () => {
    const crossAssetProfiles = {
      getProfile: async () => undefined,
      resolveProfile: async () => { throw new Error('not-used') }
    }
    const sourceCredentials = { getByRef: async () => null }
    const requestGovernanceQueue = { close: () => undefined } as never
    configureDataSourcesServicePorts({ crossAssetProfiles, sourceCredentials, requestGovernanceQueue })
    expect(dataSourcesReadPorts.crossAssetProfiles).toBe(crossAssetProfiles)
    expect(dataSourcesReadPorts.sourceCredentials).toBe(sourceCredentials)
    expect(dataSourcesReadPorts.requestGovernanceQueue).toBe(requestGovernanceQueue)
  })

  it('self-registers the sync run IPC and its audit store from the unified ports', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-runtime-'))
    const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
    const register = (productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
      expect(productId).toBe('fixture-product')
      handlers.set(method, handler)
    }
    const jobRuntime = {
      registerHandler: () => undefined,
      setSchedule: () => undefined,
      removeSchedule: () => undefined,
      listSchedules: () => [],
      enqueueDefinition: async () => ({ id: 'run-1' }),
      getRun: () => null,
      listRuns: () => [],
      listRunPage: () => ({ runs: [], nextCursor: null }),
      listRunAggregates: () => ({ state: 'available', rows: [] })
    }
    const analysisRepository = { listRuns: () => [] }
    try {
      configureDataSourcesRuntime({
        productId: 'fixture-product',
        dataDir,
        jobRuntime: jobRuntime as never,
        analysisRepository: analysisRepository as never,
        ipc: { register: register as never }
      })

      expect([...handlers.keys()]).toEqual(expect.arrayContaining([
        SYNC_RUN_IPC_METHODS.list,
        SYNC_RUN_IPC_METHODS.aggregates
      ]))
      await expect(handlers.get(SYNC_RUN_IPC_METHODS.aggregates)!({})).resolves.toEqual({
        state: 'available', rows: []
      })
      expect(existsSync(join(dataDir, 'sync-audit.sqlite'))).toBe(true)
      // 审计库建好后，别处注册的写动作（源/日历）走同一份包好的 registrar。
      const raw = register as never
      expect(withDataSourcesSyncAudit(raw)).not.toBe(raw)
    } finally {
      configureDataSourcesRuntime(undefined)
      rmSync(dataDir, { recursive: true, force: true })
    }
    expect(withDataSourcesSyncAudit(register as never)).toBe(register)
  })

  it('records audited IPC actions in the capability-owned sync audit store', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-audit-'))
    let handler: ((payload: unknown) => Promise<unknown>) | undefined
    try {
      configureDataSourcesRuntime({ productId: 'fixture-product', dataDir })
      const method = 'intelligence.macro.economicCalendar.refreshFedFomcDecision'
      const audited = withDataSourcesSyncAudit(((productId: string, registered: string, next: (payload: unknown) => Promise<unknown>) => {
        expect(productId).toBe('fixture-product')
        expect(registered).toBe(method)
        handler = next
      }) as never)
      audited('fixture-product', method, async () => ({ state: 'ok' }))
      await expect(handler!({})).resolves.toEqual({ state: 'ok' })
    } finally {
      configureDataSourcesRuntime(undefined)
    }
    const store = createSyncAuditStore(join(dataDir, 'sync-audit.sqlite'))
    try {
      expect(store.list({ since: '1970-01-01T00:00:00.000Z', limit: 10 })).toEqual([
        expect.objectContaining({
          action: 'refresh',
          target: 'macro-calendar-fed',
          outcome: 'succeeded'
        })
      ])
    } finally {
      store.close()
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('registers the collection pipeline jobs from configure on the unified jobRuntime', () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-jobs-'))
    const registered: string[] = []
    const jobRuntime = {
      registerHandler: (id: string) => { registered.push(id) },
      setSchedule: () => undefined,
      removeSchedule: () => undefined,
      listSchedules: () => [],
      enqueueDefinition: async () => ({ id: 'run-1' })
    }
    try {
      configureDataSourcesRuntime({
        productId: 'fixture-product',
        dataDir,
        jobRuntime: jobRuntime as never
      })
      expect(registered.sort()).toEqual([
        INTELLIGENCE_ARCHIVE_COMPACTION_JOB,
        INTELLIGENCE_COLLECT_SOURCE_JOB,
        INTELLIGENCE_NORMALIZE_RAW_RECORDS_JOB,
        INTELLIGENCE_PARQUET_EXPORT_JOB,
        INTELLIGENCE_PURGE_JOB,
        INTELLIGENCE_RECOVER_PENDING_RAW_RECORDS_JOB,
        INTELLIGENCE_REINDEX_JOB,
        INTELLIGENCE_REPLAY_WINDOW_JOB,
        INTELLIGENCE_TRANSLATE_ITEMS_JOB
      ].sort())
    } finally {
      configureDataSourcesRuntime(undefined)
      rmSync(dataDir, { recursive: true, force: true })
    }
  })

  it('registers source and translation IPC from capability read ports', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'data-sources-ipc-'))
    const handlers = new Map<string, (payload: unknown) => Promise<unknown>>()
    const register = (_productId: string, method: string, handler: (payload: unknown) => Promise<unknown>) => {
      handlers.set(method, handler)
    }
    const saveProfile = vi.fn(async () => ({ profileId: 'p', sourceId: 'injected-test-source', enabled: true }))
    const getSettings = vi.fn(async () => ({ autoTranslateEnabled: false }))
    const readPorts = {
      get: <T,>(capabilityId: string): T | undefined => capabilityId === 'intelligence'
        ? {
            sourcesService: { listProfiles: async () => [], saveProfile },
            translationService: { getSettings }
          } as T
        : undefined
    }
    try {
      configureDataSourcesRuntime({
        productId: 'fixture-product',
        dataDir,
        ipc: { register: register as never },
        readPorts
      })
      expect(handlers.has(DATA_SOURCES_IPC_METHODS.saveProfile)).toBe(true)
      expect(handlers.has(DATA_SOURCES_IPC_METHODS.translationGetSettings)).toBe(true)
      await expect(handlers.get(DATA_SOURCES_IPC_METHODS.translationGetSettings)!({})).resolves.toEqual({ autoTranslateEnabled: false })
      await handlers.get(DATA_SOURCES_IPC_METHODS.saveProfile)!({ sourceId: 'injected-test-source' })
      expect(saveProfile).toHaveBeenCalledWith({ sourceId: 'injected-test-source' })
    } finally {
      configureDataSourcesRuntime(undefined)
      rmSync(dataDir, { recursive: true, force: true })
    }
  })
})
