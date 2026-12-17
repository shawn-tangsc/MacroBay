import {
  allSources,
  getIntelligenceSourceDefinition,
  getSource,
  listIntelligenceSourceDefinitions,
  type SourceCatalogReader,
  type SourceItemReader
} from '@capabilities/data-sources'

/** Product-side readers passed into data-sources services (injection boundary). */
export const productSourceCatalogReader: SourceCatalogReader = {
  get: getIntelligenceSourceDefinition,
  list: listIntelligenceSourceDefinitions
}

export const productSourceItemReader: SourceItemReader = {
  get: getSource,
  all: allSources
}
