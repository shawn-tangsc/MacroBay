import type { IntelligenceSourceCatalogEntry } from '../schema/intelligenceSource'
import type { SourceDefinition } from './providerRegistryTypes'
import { createSourceCatalog, type SourceCatalog } from './sourceCatalog'

/**
 * 生成物源注册表的注入点（设计 §4.1.10 ②）：产品启动时把
 * `capabilities/generated/sourceRegistry` 的投影注入一次；data-sources 不 import 能力包、
 * 也不 import 生成物。单测可直接传数组给 createSourceCatalog / createProviderRegistry。
 */
export type SourceRegistryData = Readonly<{
  sourceCatalogEntries: readonly IntelligenceSourceCatalogEntry[]
  providerSourceItems: Readonly<Record<string, readonly SourceDefinition[]>>
}>

let current: SourceRegistryData | undefined
let currentCatalog: SourceCatalog | undefined

export function configureSourceRegistry(data: SourceRegistryData): void {
  current = Object.freeze({
    sourceCatalogEntries: Object.freeze([...data.sourceCatalogEntries]),
    providerSourceItems: data.providerSourceItems
  })
  currentCatalog = undefined
}

export function currentSourceRegistry(): SourceRegistryData {
  if (current === undefined) throw new Error('data-sources: source-registry-not-configured')
  return current
}

function sourceCatalog(): SourceCatalog {
  if (currentCatalog === undefined) currentCatalog = createSourceCatalog(currentSourceRegistry().sourceCatalogEntries)
  return currentCatalog
}

/** 注入后的源目录条目（产品读口不再各持一份 catalog 实例）。 */
export function listIntelligenceSourceDefinitions() {
  return [...sourceCatalog().list()]
}

/** 按 sourceId 取注入后的源目录条目。 */
export function getIntelligenceSourceDefinition(sourceId: string) {
  return sourceCatalog().get(sourceId)
}
