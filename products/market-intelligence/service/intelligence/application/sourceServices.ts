import './dataSourcePortBindings'

/**
 * 产品侧对 data-sources 通用服务的装配：16 个包装函数机制已迁
 * `@capabilities/data-sources/application/sourceServices`，这里只注册产品的默认读口
 * （目录/来源读口、投影输入、provider 查找）并保留原导出名与函数签名。
 */
import { registerSourceServiceDefaults, sourceServices } from '@capabilities/data-sources'
import { getProvider } from './providerRegistry'
import { productSourceCatalogReader, productSourceItemReader } from './sourceRegistryPorts'
import { productSourceProjectionInputWithCalendar as productSourceProjectionInput } from './sourceProjectionCalendarInput'

registerSourceServiceDefaults({
  catalog: productSourceCatalogReader,
  sourceItems: productSourceItemReader,
  projectionInput: productSourceProjectionInput,
  providerOf: getProvider
})

export const createDefaultSourceProfile = sourceServices.createDefaultSourceProfile
export const resolveRuntimeConfig = sourceServices.resolveRuntimeConfig
export const resolveAndValidateRuntimeConfig = sourceServices.resolveAndValidateRuntimeConfig
export const createSourceProfileStore = sourceServices.createSourceProfileStore
export const materializeDefaultSourceProfiles = sourceServices.materializeDefaultSourceProfiles
export const validateIntelligenceCredential = sourceServices.validateIntelligenceCredential
export const sourceDisplayNameFor = sourceServices.sourceDisplayNameFor
export const migrateKeylessSourceDefaults = sourceServices.migrateKeylessSourceDefaults
export const disableMaintenanceOnlyKeylessSources = sourceServices.disableMaintenanceOnlyKeylessSources
export const createIntelligenceFetchText = sourceServices.createIntelligenceFetchText
export const executeIntelligenceFetchTarget = sourceServices.executeIntelligenceFetchTarget
export const settingsView = sourceServices.settingsView
export const agentView = sourceServices.agentView
export const panelView = sourceServices.panelView
export const countAgentGroups = sourceServices.countAgentGroups
export const countAgentSources = sourceServices.countAgentSources
export const providerCount = sourceServices.providerCount
export const panelCount = sourceServices.panelCount
export const resolveSourceCapabilities = sourceServices.resolveSourceCapabilities
