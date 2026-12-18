import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'
import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'

/**
 * 投影输入：**站点级**与**源项级**分开传。
 *
 * - `sites` 只描述站点（凭据、链接、能力、分组），不再携带这个站点上的接口清单；
 * - `sources` 是源项（接口/数据系列），由服务它的能力包声明，最终归产品/能力侧；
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
