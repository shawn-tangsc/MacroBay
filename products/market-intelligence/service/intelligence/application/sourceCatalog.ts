/**
 * 产品源目录读口（薄壳）：条目数据在 `capabilities/generated/sourceRegistry`，
 * 查询机制在 `@capabilities/data-sources`（`createSourceCatalog`）。
 */
import { createSourceCatalog, currentSourceRegistry } from '@capabilities/data-sources/browser'
import './sourceRegistryConfiguration'

const catalog = createSourceCatalog(currentSourceRegistry().sourceCatalogEntries)

export function listIntelligenceSourceDefinitions() {
  return [...catalog.list()]
}

export function getIntelligenceSourceDefinition(sourceId: string) {
  return catalog.get(sourceId)
}
