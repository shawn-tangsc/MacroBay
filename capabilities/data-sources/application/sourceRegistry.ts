import type { IntelligenceSourceCatalogEntry } from '../schema/intelligenceSource'
import type { SourceDefinition } from './providerRegistryTypes'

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

export function configureSourceRegistry(data: SourceRegistryData): void {
  current = Object.freeze({
    sourceCatalogEntries: Object.freeze([...data.sourceCatalogEntries]),
    providerSourceItems: data.providerSourceItems
  })
}

export function currentSourceRegistry(): SourceRegistryData {
  if (current === undefined) throw new Error('data-sources: source-registry-not-configured')
  return current
}
