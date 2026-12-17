import { describe, expect, it } from 'vitest'

import { createSourceProfileStore, createInMemoryProfileStorage } from './sourceProfileStore'
import { sourceDisplayNameFor } from './sourceDisplayNames'
import { isDefaultEnabledDefinition } from './sourceRuntimeConfig'
import { listIntelligenceSourceDefinitions } from './sourceCatalog'
import { sourceItemReaderFromRegistries } from './sourceRegistryPorts'
import type { SourceDefinition } from './providerRegistryTypes'
import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'

const realDefinition = listIntelligenceSourceDefinitions()[0]!
const customDefinition: IntelligenceSourceDefinition = {
  ...realDefinition,
  sourceId: 'custom-injected-source',
  displayName: 'Injected Source',
  displayNameZh: '注入源',
  authMode: 'none',
  defaultEnabled: true
}
const customCatalog = {
  get: (sourceId: string) => sourceId === customDefinition.sourceId ? customDefinition : undefined,
  list: () => [customDefinition]
}
const customSource = {
  ...sourceItemReaderFromRegistries().get(realDefinition.sourceId)!,
  sourceId: customDefinition.sourceId,
  providerId: 'custom-provider'
}

describe('data-sources services read definitions from injected ports', () => {
  it('resolves display names and default profiles through the injected catalog', async () => {
    expect(sourceDisplayNameFor(customDefinition.sourceId, 'zh-CN', customCatalog)).toBe('注入源')
    const store = createSourceProfileStore(createInMemoryProfileStorage(), customCatalog)
    const profile = await store.resolveProfile(customDefinition.sourceId)
    expect(profile.sourceId).toBe(customDefinition.sourceId)
    expect(profile.enabled).toBe(true)
  })

  it('lets the injected source-item reader decide maintenance-only defaults', () => {
    const maintenanceDefinition = { ...customDefinition, defaultEnabled: undefined }
    const maintenanceOnly = new Map<string, SourceDefinition>([[customDefinition.sourceId, { ...customSource, maintenanceOnly: true }]])
    expect(isDefaultEnabledDefinition(maintenanceDefinition, { get: (id) => maintenanceOnly.get(id), all: () => [...maintenanceOnly.values()] })).toBe(false)
    expect(isDefaultEnabledDefinition(maintenanceDefinition, sourceItemReaderFromRegistries())).toBe(true)
  })
})
