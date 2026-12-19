import type { IntelligenceSourceCatalogEntry } from './intelligenceSource'
import type { SourceDefinition } from '../application/providerRegistryTypes'

/**
 * 能力包 manifest `sources` 的统一源项条目形状（设计 §4.1.10 ②）：
 * 一条源项同时携带 catalog 段（采集元数据/解析策略/适用性）与 provider 段（源项可见性/能力/面板归属）。
 *
 * 两段保留各自的原值：displayName / readiness / visibility 在两边本就有差异视图，
 * 不平面合并（那会改变投影行为）；生成器分别投影出 `sourceCatalogEntries` 与 `providerSourceItems`。
 * 只有 provider 行、没有 catalog 条目的源项（如部分官方日历源）`catalog` 可缺省。
 */
export type CapabilitySourceParserRef = string | Readonly<{ module: string; export: string }>

export type CapabilitySourceEntry = Readonly<{
  sourceId: string
  providerId: string
  parser?: CapabilitySourceParserRef
  cadence?: string
  endpoint?: string
  /** 生成物排序元数据：catalog 段/各站点 provider 段各自保持原投影顺序，不改变可见顺序。 */
  catalogOrder?: number
  providerOrder?: number
  catalog?: IntelligenceSourceCatalogEntry
  provider: SourceDefinition
}>
