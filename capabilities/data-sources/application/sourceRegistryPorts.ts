import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import type { SourceDefinition } from './providerRegistryTypes'

/**
 * 数据源服务读取「源项定义」的端口。
 *
 * 目录（catalog）与来源表（provider source items）都由产品/能力包声明；data-sources 的服务只按
 * 这个端口取定义。生产调用点必须传入注入实现，这里不保留任何默认表。
 */
export type SourceCatalogReader = Readonly<{
  get: (sourceId: string) => IntelligenceSourceDefinition | undefined
  list: () => readonly IntelligenceSourceDefinition[]
}>

export type SourceItemReader = Readonly<{
  get: (sourceId: string) => SourceDefinition | undefined
  all: () => readonly SourceDefinition[]
}>

export type SourceRegistryReaders = Readonly<{
  catalog: SourceCatalogReader
  sourceItems: SourceItemReader
}>

/** 把调用方注入的目录/来源读口装成服务要的一对端口（只做形状转接，不含数据）。 */
export function createSourceRegistryReaders(input: Readonly<{
  catalog: Readonly<{
    get: (sourceId: string) => IntelligenceSourceDefinition | undefined
    list: () => readonly IntelligenceSourceDefinition[]
  }>
  sourceItems: Readonly<{
    get: (sourceId: string) => SourceDefinition | undefined
    all: () => readonly SourceDefinition[]
  }>
}>): SourceRegistryReaders {
  const catalog: SourceCatalogReader = Object.freeze({
    get: (sourceId: string) => input.catalog.get(sourceId),
    list: () => input.catalog.list()
  })
  const sourceItems: SourceItemReader = Object.freeze({
    get: (sourceId: string) => input.sourceItems.get(sourceId),
    all: () => input.sourceItems.all()
  })
  return Object.freeze({ catalog, sourceItems })
}
