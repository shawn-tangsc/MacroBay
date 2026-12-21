import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import {
  configureDataSourcesServicePorts,
  configureDataSourcesRuntime,
  dataSourcesReadPorts,
  dataSourcesRuntime,
  dataSourcesRuntimeConfigured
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
})
