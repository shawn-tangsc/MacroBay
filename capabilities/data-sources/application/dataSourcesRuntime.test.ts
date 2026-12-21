import { afterEach, describe, expect, it, vi } from 'vitest'

import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import {
  configureDataSourcesRuntime,
  dataSourcesRuntime,
  dataSourcesRuntimeConfigured
} from './dataSourcesRuntime'
import type { SourceDefinition } from './providerRegistryTypes'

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

const sourceRegistry = {
  sourceCatalogEntries: [injectedCatalogEntry],
  providerSourceItems: { binance: [injectedSource] }
} as const

const calendarOfficialFeeds = {
  officialSourceIds: () => ['injected-test-source'],
  availability: () => ({ state: 'enabled' as const })
}

afterEach(() => {
  configureDataSourcesRuntime(undefined)
})

describe('data-sources runtime configuration', () => {
  it('reports unconfigured before configure and after reset', () => {
    expect(dataSourcesRuntimeConfigured()).toBe(false)
    expect(() => dataSourcesRuntime()).toThrow('data-sources: runtime-not-configured')
  })

  it('wires the injected source registry, readers, projection input and source services', () => {
    configureDataSourcesRuntime({
      productId: 'fixture-product',
      sourceRegistry,
      calendarOfficialFeeds
    })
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

  it('runs injected port bindings once at configure time', () => {
    const install = vi.fn()
    configureDataSourcesRuntime({
      productId: 'fixture-product',
      sourceRegistry,
      portBindings: [{ id: 'fixture-binding', install }]
    })
    expect(install).toHaveBeenCalledTimes(1)
  })

  it('projects source job ownership from the injected table', () => {
    const ownership = {
      owned: { 'injected-test-source': ['fixture-product.owned-job'] },
      additional: { other: ['fixture-product.extra-job'] }
    }
    configureDataSourcesRuntime({ productId: 'fixture-product', sourceRegistry, sourceJobOwnership: ownership })
    const runtime = dataSourcesRuntime()
    expect(runtime.sourceJobIds({ sourceId: 'injected-test-source', kind: 'feed', collection: 'none' }))
      .toEqual(['fixture-product.owned-job'])
    expect(runtime.projectJobRegistration(
      [{ sourceId: 'injected-test-source', kind: 'feed', collection: 'none' }],
      new Set(['fixture-product.owned-job'])
    )).toEqual({ 'injected-test-source': true })
  })

  it('defaults source job ownership to empty when none is injected', () => {
    configureDataSourcesRuntime({ productId: 'fixture-product', sourceRegistry })
    const runtime = dataSourcesRuntime()
    expect(runtime.sourceJobIds({ sourceId: 'some-source', kind: 'feed', collection: 'adapter' }))
      .toEqual(['market-intelligence.collect:some-source'])
  })
})
