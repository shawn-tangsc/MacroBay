/**
 * 数据源注册表的**唯一出口**：把三份声明拼成一张表，并给出取用函数。
 *
 * 三份声明各自独立，因为它们回答三个不同的问题：
 * - `providerRegistryTypes.ts` —— 一条源能声明什么（契约，已在 data-sources）；
 * - `providerDefinitions.ts` —— 每个源声明了什么（数据表，等裁定拆回 owner）；
 * - `activationRegistry.ts` —— 面板与 agent 的激活分组（数据表）。
 *
 * 聚合/按 id 查机制已迁 `@capabilities/data-sources`（`createProviderRegistry`）；
 * 这里只注入三份产品数据并保留原有导出面，调用方一行不用改。
 */
import { createProviderRegistry } from '@capabilities/data-sources/browser'
import { agentRegistry, panelRegistry } from './activationRegistry'
import { providerDefinitions } from './providerDefinitions'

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
export { providerDefinitions }
export { cryptoEtfProvider } from './cryptoEtfProvider'
export { zeroXRouterProvider, zeroXRouterCalendarSourceIds } from './zeroXRouterProvider'

const registry = createProviderRegistry({
  providers: providerDefinitions,
  agents: agentRegistry,
  panels: panelRegistry
})

export const providerRegistry = registry.providerRegistry
export const allSources = registry.allSources
export const getSource = registry.getSource
export const getProvider = registry.getProvider
export const getAgent = registry.getAgent
export const getPanel = registry.getPanel
