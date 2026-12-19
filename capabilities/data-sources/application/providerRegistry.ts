import { providerLinks } from './providerLinks'
import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'

/**
 * 数据源注册表的**查询/聚合机制**（通用，不含具体数据）：
 * 把站点声明、面板/agent 激活分组拼成一张表，并给出按 id 查的读口。
 * 站点/源项数据由调用方（产品/能力）注入；站点可见性、连接信息仍归底座。
 */
export type ProviderRegistryInput = Readonly<{
  providers: readonly ProviderDefinition[]
  agents: readonly AgentDefinition[]
  panels: readonly PanelDefinition[]
}>

export type ProviderRegistry = Readonly<{
  providerRegistry: readonly ProviderDefinition[]
  allSources: () => SourceDefinition[]
  getSource: (sourceId: string) => SourceDefinition | undefined
  getProvider: (providerId: string) => ProviderDefinition | undefined
  getAgent: (agentId: string) => AgentDefinition | undefined
  getPanel: (panelId: string) => PanelDefinition | undefined
}>

export function createProviderRegistry(input: ProviderRegistryInput): ProviderRegistry {
  const providerRegistry: readonly ProviderDefinition[] = Object.freeze(input.providers.map((provider) => ({
    ...provider,
    ...providerLinks[provider.providerId]
  })))
  const allSources = (): SourceDefinition[] =>
    providerRegistry.flatMap((provider) => [...provider.sources])
  return Object.freeze({
    providerRegistry,
    allSources,
    getSource: (sourceId: string) => allSources().find((source) => source.sourceId === sourceId),
    getProvider: (providerId: string) => providerRegistry.find((provider) => provider.providerId === providerId),
    getAgent: (agentId: string) => input.agents.find((agent) => agent.agentId === agentId),
    getPanel: (panelId: string) => input.panels.find((panel) => panel.panelId === panelId)
  })
}
