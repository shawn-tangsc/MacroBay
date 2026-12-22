import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'
import { agentRegistry, panelRegistry } from './activationRegistry'
import { createConfiguredProviderRegistry, type ProviderRegistry } from './providerRegistry'
import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'
import {
  buildSourceProjectionInput,
  type CalendarOfficialFeedsProjectionPort,
  type SourceProjectionInput
} from './sourceProjectionInput'
import {
  getIntelligenceSourceDefinition,
  listIntelligenceSourceDefinitions
} from './sourceRegistry'
import type { SourceCatalogReader, SourceItemReader } from './sourceRegistryPorts'

/**
 * 已注入源注册表（`configureSourceRegistry`）之上的默认读口。
 *
 * 产品/平台装配只注入一次数据注册表；这里提供按调用时读取的读口，
 * 模块加载顺序不影响结果（未注入时读仍抛 `data-sources: source-registry-not-configured`）。
 */
export function configuredProviderRegistry(): ProviderRegistry {
  return createConfiguredProviderRegistry()
}

export function allSources(): SourceDefinition[] {
  return configuredProviderRegistry().allSources()
}

export function getSource(sourceId: string): SourceDefinition | undefined {
  return configuredProviderRegistry().getSource(sourceId)
}

export function getProvider(providerId: string): ProviderDefinition | undefined {
  return configuredProviderRegistry().getProvider(providerId)
}

export function getAgent(agentId: string): AgentDefinition | undefined {
  return configuredProviderRegistry().getAgent(agentId)
}

export function getPanel(panelId: string): PanelDefinition | undefined {
  return configuredProviderRegistry().getPanel(panelId)
}

export const sourceCatalogReader: SourceCatalogReader = Object.freeze({
  get: (sourceId: string) => getIntelligenceSourceDefinition(sourceId),
  list: () => listIntelligenceSourceDefinitions()
})

export const sourceItemReader: SourceItemReader = Object.freeze({
  get: (sourceId: string) => getSource(sourceId),
  all: () => allSources()
})

export function configuredSourceProjectionInput(
  calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort
): SourceProjectionInput {
  const registry = configuredProviderRegistry()
  const collectionOwnerBySourceId: Record<string, IntelligenceCollectionOwner> = {}
  for (const definition of listIntelligenceSourceDefinitions()) {
    collectionOwnerBySourceId[definition.sourceId] = definition.collectionOwner
  }
  return buildSourceProjectionInput({
    providerRegistry: registry.providerRegistry,
    sources: registry.allSources(),
    collectionOwnerBySourceId,
    agents: agentRegistry,
    panels: panelRegistry,
    ...(calendarOfficialFeeds === undefined ? {} : { calendarOfficialFeeds })
  })
}
