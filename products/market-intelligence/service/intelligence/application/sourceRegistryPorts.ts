import {type SourceCatalogReader, type SourceItemReader } from '@capabilities/data-sources'
import {allSources, getSource } from './providerRegistry'
import {getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from './sourceCatalog'

/** Product-side readers passed into data-sources services (injection boundary). */
export const productSourceCatalogReader: SourceCatalogReader = {
  get: getIntelligenceSourceDefinition,
  list: listIntelligenceSourceDefinitions
}

export const productSourceItemReader: SourceItemReader = {
  get: getSource,
  all: allSources
}
