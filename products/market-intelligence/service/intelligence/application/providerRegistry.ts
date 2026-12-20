/**
 * 产品侧薄装配：数据源注册表的构造机制与默认激活分组已迁入 `@capabilities/data-sources`
 * （`createConfiguredProviderRegistry`）。这里只做两件事：加载产品源注册表注入、
 * 转发本产品的 provider 视图导出；源项条目在生成物 `capabilities/generated/sourceRegistry`。
 */
import {
  agentRegistry,
  createConfiguredProviderRegistry,
  panelRegistry
} from '@capabilities/data-sources/browser'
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

const registry = createConfiguredProviderRegistry()

export const providerDefinitions = registry.providerDefinitions
export const providerRegistry = registry.providerRegistry
export const allSources = registry.allSources
export const getSource = registry.getSource
export const getProvider = registry.getProvider
export const getAgent = registry.getAgent
export const getPanel = registry.getPanel
