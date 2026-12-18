import './dataSourcePortBindings'
/**
 * 产品侧对 data-sources 通用服务的绑定：把产品自己的源登记读口注入进去。
 *
 * data-sources 不保留默认读口；产品服务与用例统一经这里调用，参数形状与注入前一致。
 */
import {countAgentGroups as countAgentGroupsBase, countAgentSources as countAgentSourcesBase, createDefaultSourceProfile as createDefaultSourceProfileBase, createIntelligenceFetchText as createIntelligenceFetchTextBase, createSourceProfileStore as createSourceProfileStoreBase, disableMaintenanceOnlyKeylessSources as disableMaintenanceOnlyKeylessSourcesBase, executeIntelligenceFetchTarget as executeIntelligenceFetchTargetBase, migrateKeylessSourceDefaults as migrateKeylessSourceDefaultsBase, panelCount as panelCountBase, panelView as panelViewBase, providerCount as providerCountBase, resolveAndValidateRuntimeConfig as resolveAndValidateRuntimeConfigBase, resolveRuntimeConfig as resolveRuntimeConfigBase, resolveSourceCapabilities as resolveSourceCapabilitiesBase, settingsView as settingsViewBase, sourceDisplayNameFor as sourceDisplayNameForBase, agentView as agentViewBase, materializeDefaultSourceProfiles as materializeDefaultSourceProfilesBase, validateIntelligenceCredential as validateIntelligenceCredentialBase } from '@capabilities/data-sources'
import {getProvider } from './providerRegistry'
import { productSourceCatalogReader, productSourceItemReader } from './sourceRegistryPorts'
import { productSourceProjectionInputWithCalendar as productSourceProjectionInput } from './sourceProjectionCalendarInput'

export function createDefaultSourceProfile(
  definition: Parameters<typeof createDefaultSourceProfileBase>[0],
  now?: string,
  sourceItems: Parameters<typeof createDefaultSourceProfileBase>[1] = productSourceItemReader
) {
  return createDefaultSourceProfileBase(definition, sourceItems, now)
}

export function resolveRuntimeConfig(
  input: Parameters<typeof resolveRuntimeConfigBase>[0],
  sourceItems: Parameters<typeof resolveRuntimeConfigBase>[1] = productSourceItemReader
) {
  return resolveRuntimeConfigBase(input, sourceItems)
}

export function resolveAndValidateRuntimeConfig(
  input: Parameters<typeof resolveAndValidateRuntimeConfigBase>[0],
  sourceItems: Parameters<typeof resolveAndValidateRuntimeConfigBase>[1] = productSourceItemReader
) {
  return resolveAndValidateRuntimeConfigBase(input, sourceItems)
}

export function createSourceProfileStore(
  storage: Parameters<typeof createSourceProfileStoreBase>[0],
  catalog: Parameters<typeof createSourceProfileStoreBase>[1] = productSourceCatalogReader,
  sourceItems: Parameters<typeof createSourceProfileStoreBase>[2] = productSourceItemReader
) {
  return createSourceProfileStoreBase(storage, catalog, sourceItems)
}

export function materializeDefaultSourceProfiles(
  store: Parameters<typeof materializeDefaultSourceProfilesBase>[0],
  catalog: Parameters<typeof materializeDefaultSourceProfilesBase>[1] = productSourceCatalogReader,
  sourceItems: Parameters<typeof materializeDefaultSourceProfilesBase>[2] = productSourceItemReader
) {
  return materializeDefaultSourceProfilesBase(store, catalog, sourceItems)
}

export function validateIntelligenceCredential(
  input: Parameters<typeof validateIntelligenceCredentialBase>[0],
  catalog: Parameters<typeof validateIntelligenceCredentialBase>[1] = productSourceCatalogReader
) {
  return validateIntelligenceCredentialBase(input, catalog)
}

export function sourceDisplayNameFor(
  sourceId: Parameters<typeof sourceDisplayNameForBase>[0],
  language: Parameters<typeof sourceDisplayNameForBase>[1],
  catalog: Parameters<typeof sourceDisplayNameForBase>[2] = productSourceCatalogReader
) {
  return sourceDisplayNameForBase(sourceId, language, catalog)
}

type MigrateInput = Omit<
  Parameters<typeof migrateKeylessSourceDefaultsBase>[0],
  'catalog' | 'sourceItems'
> & Partial<Pick<Parameters<typeof migrateKeylessSourceDefaultsBase>[0], 'catalog' | 'sourceItems'>>

export function migrateKeylessSourceDefaults(input: MigrateInput) {
  return migrateKeylessSourceDefaultsBase({
    catalog: productSourceCatalogReader,
    sourceItems: productSourceItemReader,
    ...input
  })
}

type DisableMaintenanceInput = Omit<
  Parameters<typeof disableMaintenanceOnlyKeylessSourcesBase>[0],
  'catalog' | 'sourceItems'
> & Partial<Pick<Parameters<typeof disableMaintenanceOnlyKeylessSourcesBase>[0], 'catalog' | 'sourceItems'>>

export function disableMaintenanceOnlyKeylessSources(input: DisableMaintenanceInput) {
  return disableMaintenanceOnlyKeylessSourcesBase({
    catalog: productSourceCatalogReader,
    sourceItems: productSourceItemReader,
    ...input
  })
}

type FetchDeps = Parameters<typeof executeIntelligenceFetchTargetBase>[2]

export function createIntelligenceFetchText(
  deps: Omit<FetchDeps, 'catalog'> & Partial<Pick<FetchDeps, 'catalog'>>
) {
  return createIntelligenceFetchTextBase({
    catalog: productSourceCatalogReader,
    ...deps
  })
}

export function executeIntelligenceFetchTarget(
  target: Parameters<typeof executeIntelligenceFetchTargetBase>[0],
  sourceId: Parameters<typeof executeIntelligenceFetchTargetBase>[1],
  deps: Omit<FetchDeps, 'catalog'> & Partial<Pick<FetchDeps, 'catalog'>>
) {
  return executeIntelligenceFetchTargetBase(target, sourceId, {
    catalog: productSourceCatalogReader,
    ...deps
  })
}

export function settingsView(
  state: Parameters<typeof settingsViewBase>[0] = {},
  input: Parameters<typeof settingsViewBase>[1] = productSourceProjectionInput()
) {
  return settingsViewBase(state, input)
}

export function agentView(
  agentId: Parameters<typeof agentViewBase>[0],
  state: Parameters<typeof agentViewBase>[1] = {},
  input: Parameters<typeof agentViewBase>[2] = productSourceProjectionInput()
) {
  return agentViewBase(agentId, state, input)
}

export function panelView(
  panelId: Parameters<typeof panelViewBase>[0],
  state: Parameters<typeof panelViewBase>[1] = {},
  input: Parameters<typeof panelViewBase>[2] = productSourceProjectionInput()
) {
  return panelViewBase(panelId, state, input)
}

export function countAgentGroups(
  agentId: Parameters<typeof countAgentGroupsBase>[0],
  input: Parameters<typeof countAgentGroupsBase>[1] = productSourceProjectionInput()
) {
  return countAgentGroupsBase(agentId, input)
}

export function countAgentSources(
  agentId: Parameters<typeof countAgentSourcesBase>[0],
  input: Parameters<typeof countAgentSourcesBase>[1] = productSourceProjectionInput()
) {
  return countAgentSourcesBase(agentId, input)
}

export function providerCount(
  input: Parameters<typeof providerCountBase>[0] = productSourceProjectionInput()
) {
  return providerCountBase(input)
}

export function panelCount(
  input: Parameters<typeof panelCountBase>[0] = productSourceProjectionInput()
) {
  return panelCountBase(input)
}

export function resolveSourceCapabilities(
  source: Parameters<typeof resolveSourceCapabilitiesBase>[0],
  provider: Parameters<typeof resolveSourceCapabilitiesBase>[1] = getProvider(source.providerId)
) {
  return resolveSourceCapabilitiesBase(source, provider)
}
