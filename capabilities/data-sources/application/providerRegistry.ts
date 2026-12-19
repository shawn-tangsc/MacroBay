import { providerLinks } from './providerLinks'
import { providerSites } from './providerSites'
import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'

/**
 * 数据源注册表的**查询/聚合机制**（通用，不含具体数据）：
 * 把站点声明、源项清单与面板/agent 激活分组拼成一张表，并给出按 id 查的读口。
 * 站点在 `providerSites`（底座）；源项由调用方注入（generated sourceRegistry 或单测数组）。
 */
export type ProviderRegistryInput = Readonly<{
  /** 注入的源项行（providerId → 该站点下的源项） */
  sourceItems?: Readonly<Record<string, readonly SourceDefinition[]>>
  /** 兼容：已经拼好的 provider 定义（含 sources）；给了就不再从 providerSites 拼。 */
  providers?: readonly ProviderDefinition[]
  agents: readonly AgentDefinition[]
  panels: readonly PanelDefinition[]
}>

export type ProviderRegistry = Readonly<{
  providerDefinitions: readonly ProviderDefinition[]
  providerRegistry: readonly ProviderDefinition[]
  allSources: () => SourceDefinition[]
  getSource: (sourceId: string) => SourceDefinition | undefined
  getProvider: (providerId: string) => ProviderDefinition | undefined
  getAgent: (agentId: string) => AgentDefinition | undefined
  getPanel: (panelId: string) => PanelDefinition | undefined
}>

export function createProviderRegistry(input: ProviderRegistryInput): ProviderRegistry {
  const sourceItems = input.sourceItems ?? {}
  const providerDefinitions: readonly ProviderDefinition[] = Object.freeze(
    input.providers !== undefined
      ? [...input.providers]
      : providerSites.map((site) => ({
        ...site,
        sources: [...(sourceItems[site.providerId] ?? [])]
      }))
  )
  const providerRegistry: readonly ProviderDefinition[] = Object.freeze(providerDefinitions.map((provider) => ({
    ...provider,
    ...providerLinks[provider.providerId]
  })))
  const allSources = (): SourceDefinition[] =>
    providerRegistry.flatMap((provider) => [...provider.sources])
  return Object.freeze({
    providerDefinitions,
    providerRegistry,
    allSources,
    getSource: (sourceId: string) => allSources().find((source) => source.sourceId === sourceId),
    getProvider: (providerId: string) => providerRegistry.find((provider) => provider.providerId === providerId),
    getAgent: (agentId: string) => input.agents.find((agent) => agent.agentId === agentId),
    getPanel: (panelId: string) => input.panels.find((panel) => panel.panelId === panelId)
  })
}
