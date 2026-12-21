import type { ProviderDefinition } from './providerRegistryTypes'
import type { SourceCatalogReader, SourceItemReader } from './sourceRegistryPorts'
import type { SourceProjectionInput } from './sourceProjectionInput'
import { countAgentGroups as countAgentGroupsBase, countAgentSources as countAgentSourcesBase, panelCount as panelCountBase, panelView as panelViewBase, providerCount as providerCountBase, settingsView as settingsViewBase, agentView as agentViewBase } from './sourceProjection'
import { disableMaintenanceOnlyKeylessSources as disableMaintenanceOnlyKeylessSourcesBase, migrateKeylessSourceDefaults as migrateKeylessSourceDefaultsBase } from './keylessSourceDefaultsMigration'
import { createDefaultSourceProfile as createDefaultSourceProfileBase, resolveAndValidateRuntimeConfig as resolveAndValidateRuntimeConfigBase, resolveRuntimeConfig as resolveRuntimeConfigBase } from './sourceRuntimeConfig'
import { createSourceProfileStore as createSourceProfileStoreBase } from './sourceProfileStore'
import { materializeDefaultSourceProfiles as materializeDefaultSourceProfilesBase } from './defaultSourceProfiles'
import { validateIntelligenceCredential as validateIntelligenceCredentialBase } from './intelligenceCredentialValidation'
import { sourceDisplayNameFor as sourceDisplayNameForBase } from './sourceDisplayNames'
import { createIntelligenceFetchText as createIntelligenceFetchTextBase, executeIntelligenceFetchTarget as executeIntelligenceFetchTargetBase } from '../adapters/intelligenceHttpFetch'
import { resolveSourceCapabilities as resolveSourceCapabilitiesBase } from './sourceCapabilities'
import {
  configuredProviderRegistry,
  sourceCatalogReader,
  sourceItemReader
} from './configuredSources'
import { agentRegistry, panelRegistry } from './activationRegistry'
import { listIntelligenceSourceDefinitions } from './sourceRegistry'
import { buildSourceProjectionInput } from './sourceProjectionInput'

/**
 * data-sources 通用服务的默认读口注册：目录/来源读口、投影输入与 provider 查找由产品/能力的
 * 装配层注册；这里不保留任何默认表，也不 import 能力/产品。
 */
export type SourceServiceDefaults = Readonly<{
  catalog: SourceCatalogReader
  sourceItems: SourceItemReader
  projectionInput: () => SourceProjectionInput
  providerOf: (providerId: string) => ProviderDefinition | undefined
}>

let currentDefaults: SourceServiceDefaults | undefined

export function registerSourceServiceDefaults(defaults: SourceServiceDefaults): void {
  currentDefaults = defaults
}

/** 装配层注入默认读口并取回带默认读口的服务对象（唯一装配缝，产品旧入口只转发结果）。 */
export function configureSourceServices(defaults: SourceServiceDefaults) {
  registerSourceServiceDefaults(defaults)
  return sourceServices
}

export function requireSourceServiceDefaults(): SourceServiceDefaults {
  if (currentDefaults !== undefined) return currentDefaults
  try {
    const registry = configuredProviderRegistry()
    const collectionOwnerBySourceId: Record<string, 'adapter' | 'product'> = {}
    for (const definition of listIntelligenceSourceDefinitions()) {
      collectionOwnerBySourceId[definition.sourceId] = definition.collectionOwner
    }
    currentDefaults = Object.freeze({
      catalog: sourceCatalogReader,
      sourceItems: sourceItemReader,
      projectionInput: () => buildSourceProjectionInput({
        providerRegistry: registry.providerRegistry,
        sources: registry.allSources(),
        collectionOwnerBySourceId,
        agents: agentRegistry,
        panels: panelRegistry
      }),
      providerOf: registry.getProvider
    })
    return currentDefaults
  } catch {
    throw new Error('data-sources: source-service-defaults-not-registered')
  }
}

export function createDefaultSourceProfile(
  definition: Parameters<typeof createDefaultSourceProfileBase>[0],
  now?: string,
  sourceItems: Parameters<typeof createDefaultSourceProfileBase>[1] = requireSourceServiceDefaults().sourceItems
) {
  return createDefaultSourceProfileBase(definition, sourceItems, now)
}

export function resolveRuntimeConfig(
  input: Parameters<typeof resolveRuntimeConfigBase>[0],
  sourceItems: Parameters<typeof resolveRuntimeConfigBase>[1] = requireSourceServiceDefaults().sourceItems
) {
  return resolveRuntimeConfigBase(input, sourceItems)
}

export function resolveAndValidateRuntimeConfig(
  input: Parameters<typeof resolveAndValidateRuntimeConfigBase>[0],
  sourceItems: Parameters<typeof resolveAndValidateRuntimeConfigBase>[1] = requireSourceServiceDefaults().sourceItems
) {
  return resolveAndValidateRuntimeConfigBase(input, sourceItems)
}

export function createSourceProfileStore(
  storage: Parameters<typeof createSourceProfileStoreBase>[0],
  catalog: Parameters<typeof createSourceProfileStoreBase>[1] = requireSourceServiceDefaults().catalog,
  sourceItems: Parameters<typeof createSourceProfileStoreBase>[2] = requireSourceServiceDefaults().sourceItems
) {
  return createSourceProfileStoreBase(storage, catalog, sourceItems)
}

export function materializeDefaultSourceProfiles(
  store: Parameters<typeof materializeDefaultSourceProfilesBase>[0],
  catalog: Parameters<typeof materializeDefaultSourceProfilesBase>[1] = requireSourceServiceDefaults().catalog,
  sourceItems: Parameters<typeof materializeDefaultSourceProfilesBase>[2] = requireSourceServiceDefaults().sourceItems
) {
  return materializeDefaultSourceProfilesBase(store, catalog, sourceItems)
}

export function validateIntelligenceCredential(
  input: Parameters<typeof validateIntelligenceCredentialBase>[0],
  catalog: Parameters<typeof validateIntelligenceCredentialBase>[1] = requireSourceServiceDefaults().catalog
) {
  return validateIntelligenceCredentialBase(input, catalog)
}

export function sourceDisplayNameFor(
  sourceId: Parameters<typeof sourceDisplayNameForBase>[0],
  language: Parameters<typeof sourceDisplayNameForBase>[1],
  catalog: Parameters<typeof sourceDisplayNameForBase>[2] = requireSourceServiceDefaults().catalog
) {
  return sourceDisplayNameForBase(sourceId, language, catalog)
}

type MigrateInput = Omit<
  Parameters<typeof migrateKeylessSourceDefaultsBase>[0],
  'catalog' | 'sourceItems'
> & Partial<Pick<Parameters<typeof migrateKeylessSourceDefaultsBase>[0], 'catalog' | 'sourceItems'>>

export function migrateKeylessSourceDefaults(input: MigrateInput) {
  const defaults = requireSourceServiceDefaults()
  return migrateKeylessSourceDefaultsBase({
    catalog: defaults.catalog,
    sourceItems: defaults.sourceItems,
    ...input
  })
}

type DisableMaintenanceInput = Omit<
  Parameters<typeof disableMaintenanceOnlyKeylessSourcesBase>[0],
  'catalog' | 'sourceItems'
> & Partial<Pick<Parameters<typeof disableMaintenanceOnlyKeylessSourcesBase>[0], 'catalog' | 'sourceItems'>>

export function disableMaintenanceOnlyKeylessSources(input: DisableMaintenanceInput) {
  const defaults = requireSourceServiceDefaults()
  return disableMaintenanceOnlyKeylessSourcesBase({
    catalog: defaults.catalog,
    sourceItems: defaults.sourceItems,
    ...input
  })
}

type FetchDeps = Parameters<typeof executeIntelligenceFetchTargetBase>[2]

export function createIntelligenceFetchText(
  deps: Omit<FetchDeps, 'catalog'> & Partial<Pick<FetchDeps, 'catalog'>>
) {
  return createIntelligenceFetchTextBase({
    catalog: requireSourceServiceDefaults().catalog,
    ...deps
  })
}

export function executeIntelligenceFetchTarget(
  target: Parameters<typeof executeIntelligenceFetchTargetBase>[0],
  sourceId: Parameters<typeof executeIntelligenceFetchTargetBase>[1],
  deps: Omit<FetchDeps, 'catalog'> & Partial<Pick<FetchDeps, 'catalog'>>
) {
  return executeIntelligenceFetchTargetBase(target, sourceId, {
    catalog: requireSourceServiceDefaults().catalog,
    ...deps
  })
}

export function settingsView(
  state: Parameters<typeof settingsViewBase>[0] = {},
  input: Parameters<typeof settingsViewBase>[1] = requireSourceServiceDefaults().projectionInput()
) {
  return settingsViewBase(state, input)
}

export function agentView(
  agentId: Parameters<typeof agentViewBase>[0],
  state: Parameters<typeof agentViewBase>[1] = {},
  input: Parameters<typeof agentViewBase>[2] = requireSourceServiceDefaults().projectionInput()
) {
  return agentViewBase(agentId, state, input)
}

export function panelView(
  panelId: Parameters<typeof panelViewBase>[0],
  state: Parameters<typeof panelViewBase>[1] = {},
  input: Parameters<typeof panelViewBase>[2] = requireSourceServiceDefaults().projectionInput()
) {
  return panelViewBase(panelId, state, input)
}

export function countAgentGroups(
  agentId: Parameters<typeof countAgentGroupsBase>[0],
  input: Parameters<typeof countAgentGroupsBase>[1] = requireSourceServiceDefaults().projectionInput()
) {
  return countAgentGroupsBase(agentId, input)
}

export function countAgentSources(
  agentId: Parameters<typeof countAgentSourcesBase>[0],
  input: Parameters<typeof countAgentSourcesBase>[1] = requireSourceServiceDefaults().projectionInput()
) {
  return countAgentSourcesBase(agentId, input)
}

export function providerCount(
  input: Parameters<typeof providerCountBase>[0] = requireSourceServiceDefaults().projectionInput()
) {
  return providerCountBase(input)
}

export function panelCount(
  input: Parameters<typeof panelCountBase>[0] = requireSourceServiceDefaults().projectionInput()
) {
  return panelCountBase(input)
}

export function resolveSourceCapabilities(
  source: Parameters<typeof resolveSourceCapabilitiesBase>[0],
  provider: Parameters<typeof resolveSourceCapabilitiesBase>[1] = requireSourceServiceDefaults().providerOf(source.providerId)
) {
  return resolveSourceCapabilitiesBase(source, provider)
}

/** 16 个带默认读口的包装函数（默认读口由装配层注册）。导出成对象避免与底座基础函数重名。 */
export const sourceServices = Object.freeze({
  createDefaultSourceProfile,
  resolveRuntimeConfig,
  resolveAndValidateRuntimeConfig,
  createSourceProfileStore,
  materializeDefaultSourceProfiles,
  validateIntelligenceCredential,
  sourceDisplayNameFor,
  migrateKeylessSourceDefaults,
  disableMaintenanceOnlyKeylessSources,
  createIntelligenceFetchText,
  executeIntelligenceFetchTarget,
  settingsView,
  agentView,
  panelView,
  countAgentGroups,
  countAgentSources,
  providerCount,
  panelCount,
  resolveSourceCapabilities
})
