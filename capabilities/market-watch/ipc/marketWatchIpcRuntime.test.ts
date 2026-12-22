import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureMarketWatchRuntime, marketWatchRuntimeConfigured } from '../analysis/marketStateSnapshot'
import { marketWatchCapabilityManifest } from '../capability.manifest'
import { marketWatchReadPorts } from '../public-query/marketWatchReadPorts'
import {
  configureMarketWatchRetentionStores,
  marketWatchRetentionStores
} from '../public-query/marketWatchRetentionPorts'
import {
  configureMarketWatchCrossAssetIpcState,
  marketWatchIpcConfiguredFor
} from './marketWatchIpcRuntime'

vi.mock('electron', () => ({ net: { fetch: () => Promise.reject(new Error('offline-in-test')) } }))

const AS_OF = '2026-12-21T00:00:00.000Z'
const tempDirs: string[] = []

function dataSourcesPort() {
  return {
    crossAssetProfiles: {
      getProfile: async () => undefined,
      resolveProfile: async (sourceId: string) => ({ sourceId, enabled: false, credentialRef: null })
    },
    sourceCredentials: { getByRef: async () => null },
    requestGovernanceQueue: { enqueue: async () => undefined, close: () => undefined }
  }
}

function configureWithIpc(dataSourcesOverride?: unknown): Map<string, (payload: unknown) => unknown | Promise<unknown>> {
  const handlers = new Map<string, (payload: unknown) => unknown | Promise<unknown>>()
  const dataDir = mkdtempSync(join(tmpdir(), 'mw-ipc-runtime-'))
  tempDirs.push(dataDir)
  const jobRuntime = new Proxy(
    { listSchedules: () => [], listRuns: () => [] },
    { get: (target, key) => (target as Record<string, unknown>)[key as string] ?? vi.fn(async () => undefined) }
  )
  configureMarketWatchRuntime({
    productId: 'market-intelligence',
    dataDir,
    now: () => AS_OF,
    newId: () => 'fixed-id',
    jobRuntime,
    platformFetch: async () => { throw new Error('offline-in-test') },
    getNetworkSettings: async () => ({}),
    getTimeZone: () => 'UTC',
    ipc: {
      register: (
        productId: string,
        method: string,
        handler: (payload: unknown) => unknown | Promise<unknown>
      ) => {
        expect(productId).toBe('market-intelligence')
        handlers.set(method, handler)
      }
    },
    notifications: { submit: async () => ({ accepted: true }) },
    readPorts: {
      get: (capabilityId: string) => {
        if (capabilityId === 'data-sources') return dataSourcesOverride ?? dataSourcesPort()
        if (capabilityId === 'event-watch') return { queryMarketCalendarMonth: () => ({ state: 'unavailable', failureCode: 'query-unavailable' }) }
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
    }
  } as never)
  return handlers
}

afterEach(() => {
  configureMarketWatchRuntime(undefined)
  configureMarketWatchCrossAssetIpcState(undefined)
  configureMarketWatchRetentionStores(undefined)
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('market-watch IPC 自注册（统一 CapabilityRuntimePorts.ipc.register）', () => {
  it('configureMarketWatchRuntime 注册 manifest 声明的全部 11 条 IPC 通道', () => {
    const handlers = configureWithIpc()
    const declared = (marketWatchCapabilityManifest.ipc ?? []).map(entry => entry.channel).sort()
    expect(declared).toHaveLength(11)
    expect([...handlers.keys()].sort()).toEqual(declared)
    expect(marketWatchRuntimeConfigured()).toBe(true)
    expect(marketWatchIpcConfiguredFor('market-intelligence')).toBe(true)
  })

  it('cross-asset handler 经统一端口自建配置后能读 real configuration，不抛', async () => {
    const handlers = configureWithIpc()
    const getSourceConfiguration = handlers.get('intelligence.crossAsset.getSourceConfiguration')!
    await expect(Promise.resolve(getSourceConfiguration({}))).resolves.toMatchObject({ state: 'default', enabled: false })
  })

  it('cross-asset 的 getSourceConfiguration 在晚绑定配置后读到同一份配置', async () => {
    const handlers = configureWithIpc()
    const configuration = {
      read: async () => ({ state: 'configured' as const, enabled: true })
    }
    configureMarketWatchCrossAssetIpcState({
      configuration: configuration as never,
      now: () => Date.parse(AS_OF)
    })
    const handler = handlers.get('intelligence.crossAsset.getSourceConfiguration')!
    const result = await handler({}) as { state?: string }
    expect(result.state).not.toBe('unavailable')
  })

  it('宏观快照/看板状态/背离读口在能力读口未接线时各自 fail-closed', async () => {
    const handlers = configureWithIpc()
    await expect(Promise.resolve(handlers.get('intelligence.macro.marketSnapshot.query')!({}))).resolves.toMatchObject({ state: 'empty' })
    await expect(Promise.resolve(handlers.get('intelligence.macro.dashboardFeedStatus.query')!({}))).resolves.toMatchObject({ state: 'available' })
    const divergence = await handlers.get('intelligence.queryMarketDivergence')!({ unexpected: true }) as { state: string; reason?: string }
    expect(divergence).toMatchObject({ state: 'unavailable', reason: 'bad-payload' })
  })

  it('data-sources 读口事后失效时宏观快照仍返回读数，只把来源注记置 false', async () => {
    let readable = true
    const base = dataSourcesPort()
    const handlers = configureWithIpc({
      get crossAssetProfiles() {
        if (!readable) throw new Error('data-sources: read-ports-not-configured')
        return base.crossAssetProfiles
      },
      get sourceCredentials() {
        if (!readable) throw new Error('data-sources: read-ports-not-configured')
        return base.sourceCredentials
      },
      requestGovernanceQueue: base.requestGovernanceQueue
    })
    readable = false
    const result = await handlers.get('intelligence.macro.marketSnapshot.query')!({}) as { state?: string; source?: unknown }
    expect(result.state).toBe('empty')
    expect(result.source).toEqual({ enabled: false, hasCredential: false })
  })

  it('cleanup 后同一产品可重新注册；不重复注册同一产品', () => {
    const first = configureWithIpc()
    expect(first.size).toBe(11)
    // 同一产品再次 configure 不重复登记（真实注册表对重复 method 会抛错）。
    expect(() => configureWithIpc()).not.toThrow()
    configureMarketWatchRuntime(undefined)
    expect(marketWatchIpcConfiguredFor('market-intelligence')).toBe(false)
    const again = configureWithIpc()
    expect(again.size).toBe(11)
  })
})

describe('数据保留期读口（retentionStores）晚绑定目标', () => {
  const macroStore = { retention: () => ({ thinned: 0, deleted: 0 }), note: () => undefined }
  const crossAssetStore = { retention: () => ({ thinned: 0, deleted: 0 }), note: () => undefined }

  it('configure 时不求值；作业执行时调用 retentionStores() 取到当前 store', () => {
    expect(marketWatchReadPorts.retentionStores).toBeTypeOf('function')
    expect(marketWatchRetentionStores().skipReasons).toEqual({
      macro: 'store-unavailable',
      crossAsset: 'cross-asset-store-unavailable'
    })
    configureMarketWatchRetentionStores({ macroStore, crossAssetStore })
    expect(marketWatchReadPorts.retentionStores()).toEqual({
      macroStore,
      crossAssetStore,
      skipReasons: {}
    })
  })

  it('crossAssetStore 缺席时保留 cross-asset-store-unavailable 跳过语义，macro 照常给', () => {
    configureMarketWatchRetentionStores({ macroStore })
    expect(marketWatchReadPorts.retentionStores()).toEqual({
      macroStore,
      skipReasons: { crossAsset: 'cross-asset-store-unavailable' }
    })
  })
})
