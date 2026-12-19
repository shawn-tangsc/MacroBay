import type { IntelligenceSourceCatalogEntry, IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import { attachSourceApplicability } from './sourceCatalogApplicability'

/** 注入式源目录读口：目录条目由调用方（产品装配/测试）传入，底座不认识具体条目。 */
export type SourceCatalog = Readonly<{
  get: (sourceId: string) => IntelligenceSourceDefinition | undefined
  list: () => readonly IntelligenceSourceDefinition[]
}>

function cloneEntry(entry: IntelligenceSourceCatalogEntry): IntelligenceSourceDefinition {
  return attachSourceApplicability({
    ...entry,
    adapterConfig: { ...entry.adapterConfig }
  })
}

/** 由注入的目录条目构造读口；条目已带好适用性默认值，这里只做逐条克隆（行为与原目录查询一致）。 */
export function createSourceCatalog(entries: readonly IntelligenceSourceCatalogEntry[]): SourceCatalog {
  const catalog = entries.map(cloneEntry)
  return Object.freeze({
    get: (sourceId: string) => {
      const definition = catalog.find((entry) => entry.sourceId === sourceId)
      return definition === undefined ? undefined : cloneEntry(definition)
    },
    list: () => catalog.map(cloneEntry)
  })
}
