/**
 * 数据源注册表的**唯一出口**：站点在底座 `providerSites`，源项条目在生成物
 * `capabilities/generated/sourceRegistry`，聚合/按 id 查机制在 `@capabilities/data-sources`。
 * 这里只注入 products 自己的激活分组（agent/panel 数据仍在产品，后续批次再收）。
 */
import { createProviderRegistry, currentSourceRegistry } from '@capabilities/data-sources/browser'
import { agentRegistry, panelRegistry } from './activationRegistry'
import './sourceRegistryConfiguration'

export type {
  ActivationGroupDefinition,
  AgentDefinition,
  AgentId,
  PanelDefinition,
  PanelId,
  ProviderDefinition,
  ProviderNoticeKind,
  SourceCapabilities,
  SourceCategory,
  SourceCollection,
  SourceDefinition,
  SourceKind,
  SourcePurpose,
  SourceReadiness,
  SourceTier,
  SourceVisibility
} from '@capabilities/data-sources'

export { agentRegistry, panelRegistry }
export { cryptoEtfProvider } from './cryptoEtfProvider'
export { zeroXRouterProvider, zeroXRouterCalendarSourceIds } from './zeroXRouterProvider'

const registry = createProviderRegistry({
  sourceItems: currentSourceRegistry().providerSourceItems,
  agents: agentRegistry,
  panels: panelRegistry
})

export const providerDefinitions = registry.providerDefinitions
export const providerRegistry = registry.providerRegistry
export const allSources = registry.allSources
export const getSource = registry.getSource
export const getProvider = registry.getProvider
export const getAgent = registry.getAgent
export const getPanel = registry.getPanel
