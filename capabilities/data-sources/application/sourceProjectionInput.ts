import type { AgentDefinition, PanelDefinition, ProviderDefinition, SourceDefinition } from './providerRegistryTypes'
import type { IntelligenceCollectionOwner } from '../schema/intelligenceSource'

export type CalendarOfficialFeedsAvailability =
  | Readonly<{ state: 'disabled' }>
  | Readonly<{ state: 'enabled' }>
  | Readonly<{ state: 'unavailable'; reasonCode: string }>

/**
 * 日历官方腿判读的注入端口。
 *
 * 投影留在 data-sources，日历腿的「来源全关 / 可读 / 取不到」归 event-watch；
 * 产品装配处把 event-watch 的实现接进来，data-sources 不反向依赖能力包（G11）。
 */
export type CalendarOfficialFeedsProjectionPort = Readonly<{
  officialSourceIds: (sources: readonly SourceDefinition[]) => readonly string[]
  availability: (
    sources: readonly (SourceDefinition & Readonly<{ enabled: boolean }>)[],
    officialSourceIds: readonly string[]
  ) => CalendarOfficialFeedsAvailability
}>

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
  calendarOfficialFeeds?: CalendarOfficialFeedsProjectionPort
}>
