import { createSourceRegistryReaders } from '@capabilities/data-sources/browser'
import { allSources, getSource } from './providerRegistry'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import './sourceRegistryConfiguration.ts'

/**
 * 产品侧对 data-sources 读口工厂的装配：只注入目录/来源读口（产品数据表等裁定拆回 owner）；
 * 读口形状与装配机制在 `@capabilities/data-sources`。
 */
const readers = createSourceRegistryReaders({
  catalog: {
    get: getIntelligenceSourceDefinition,
    list: listIntelligenceSourceDefinitions
  },
  sourceItems: {
    get: getSource,
    all: allSources
  }
})

export const productSourceCatalogReader = readers.catalog
export const productSourceItemReader = readers.sourceItems
