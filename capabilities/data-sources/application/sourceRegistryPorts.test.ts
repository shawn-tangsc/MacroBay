import { describe, expect, it } from 'vitest'

import { createSourceProfileStore, createInMemoryProfileStorage } from './sourceProfileStore'
import { sourceDisplayNameFor } from './sourceDisplayNames'
import { isDefaultEnabledDefinition } from './sourceRuntimeConfig'
import type { SourceItemReader } from './sourceRegistryPorts'
import type { SourceDefinition } from './providerRegistryTypes'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'

const customDefinition: IntelligenceSourceDefinition = {
  sourceId: 'custom-injected-source',
  displayName: 'Injected Source',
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
}
const customCatalog = {
  get: (sourceId: string) => sourceId === customDefinition.sourceId ? customDefinition : undefined,
  list: () => [customDefinition]
}
const customSource: SourceDefinition = {
  sourceId: customDefinition.sourceId,
  providerId: 'custom-provider',
  displayName: 'Injected Source',
  agents: ['crypto'],
  panels: [],
  visibility: 'visible',
  collection: 'adapter',
  kind: 'feed',
  capabilities: { runNow: 'adapter', testConnection: false },
  readiness: 'live'
}
const customSourceItems: SourceItemReader = {
  get: (sourceId) => sourceId === customSource.sourceId ? customSource : undefined,
  all: () => [customSource]
}

describe('data-sources services read definitions from injected ports', () => {
  it('resolves display names and default profiles through the injected catalog', async () => {
    expect(sourceDisplayNameFor(customDefinition.sourceId, 'zh-CN', customCatalog)).toBe('注入源')
    const store = createSourceProfileStore(createInMemoryProfileStorage(), customCatalog, customSourceItems)
    const profile = await store.resolveProfile(customDefinition.sourceId)
    expect(profile.sourceId).toBe(customDefinition.sourceId)
    expect(profile.enabled).toBe(true)
  })

  it('lets the injected source-item reader decide maintenance-only defaults', () => {
    const maintenanceDefinition = { ...customDefinition, defaultEnabled: undefined }
    const maintenanceOnly = new Map<string, SourceDefinition>([[customDefinition.sourceId, { ...customSource, maintenanceOnly: true }]])
    expect(isDefaultEnabledDefinition(maintenanceDefinition, { get: (id) => maintenanceOnly.get(id), all: () => [...maintenanceOnly.values()] })).toBe(false)
    expect(isDefaultEnabledDefinition(maintenanceDefinition, customSourceItems)).toBe(true)
  })
})
