import type { IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import type { SourceDefinition } from './providerRegistryTypes'
import { allSources, getSource } from './providerRegistry'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from './sourceCatalog'

/**
 * 数据源服务读取「源项定义」的端口。
 *
 * 目录（catalog）与来源表（provider source items）都由产品/能力包声明；data-sources 的服务只按
 * 这个端口取定义。默认实现暂时读 data-sources 内的现行表，生产调用点应传入注入实现。
 */
export type SourceCatalogReader = Readonly<{
  get: (sourceId: string) => IntelligenceSourceDefinition | undefined
  list: () => readonly IntelligenceSourceDefinition[]
}>

export type SourceItemReader = Readonly<{
  get: (sourceId: string) => SourceDefinition | undefined
  all: () => readonly SourceDefinition[]
}>

export function sourceCatalogReaderFromRegistries(): SourceCatalogReader {
  return {
    get: getIntelligenceSourceDefinition,
    list: listIntelligenceSourceDefinitions
  }
}

export function sourceItemReaderFromRegistries(): SourceItemReader {
  return {
    get: getSource,
    all: allSources
  }
}
