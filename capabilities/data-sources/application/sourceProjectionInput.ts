import { agentRegistry, allSources, panelRegistry, providerRegistry } from './providerRegistry'
import { listIntelligenceSourceDefinitions } from './sourceCatalog'
import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'
import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'

/**
 * 投影输入：**站点级**与**源项级**分开传。
 *
 * - `sites` 只描述站点（凭据、链接、能力、分组），不再携带这个站点上的接口清单；
 * - `sources` 是源项（接口/数据系列），由服务它的能力包声明，最终退回产品/能力侧；
 * - `collectionOwnerBySourceId` 来自源项目录（采集节奏归通用适配器还是产品作业）。
 */
export type SourceSiteDefinition = Readonly<Omit<ProviderDefinition, 'sources'>>

export type SourceProjectionInput = Readonly<{
  sites: readonly SourceSiteDefinition[]
  sources: readonly SourceDefinition[]
  collectionOwnerBySourceId?: Readonly<Record<string, IntelligenceCollectionOwner>>
  agents?: readonly AgentDefinition[]
  panels?: readonly PanelDefinition[]
}>

/**
 * 临时默认输入：从现行三张表拼出投影输入。
 *
 * 源项表退回产品/能力包之后，这个函数只留在测试与兼容路径；
 * 生产调用点（`intelligenceSourcesService`）自己构造 `SourceProjectionInput`。
 */
export function sourceProjectionInputFromRegistries(): SourceProjectionInput {
  const collectionOwnerBySourceId: Record<string, IntelligenceCollectionOwner> = {}
  for (const definition of listIntelligenceSourceDefinitions()) {
    collectionOwnerBySourceId[definition.sourceId] = definition.collectionOwner
  }
  return {
    sites: providerRegistry.map(siteOf),
    sources: allSources(),
    collectionOwnerBySourceId,
    agents: agentRegistry,
    panels: panelRegistry
  }
}

function siteOf(provider: ProviderDefinition): SourceSiteDefinition {
  const { sources, ...site } = provider
  const credentialSource = (site.credentialSourceId === undefined
    ? undefined
    : sources.find((candidate) => candidate.sourceId === site.credentialSourceId))
    ?? sources.find((candidate) => candidate.collection === 'adapter')
  return credentialSource === undefined
    ? site
    : { ...site, credentialSourceId: credentialSource.sourceId }
}
