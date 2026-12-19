import type { IntelligenceFocusMarket, IntelligenceSourceApplicability, IntelligenceSourceCatalogEntry, IntelligenceSourceDefinition } from '../schema/intelligenceSource'

/** 源项的适用性种子表（由拥有该条目的能力/产品提供；底座不认识具体条目）。 */
export type SourceApplicabilitySeeds = Readonly<Record<string, IntelligenceSourceApplicability>>

export const DEFAULT_SOURCE_APPLICABILITY: IntelligenceSourceApplicability = Object.freeze({
  sourceKind: 'mixed-news-hub',
  applicabilityMode: 'market-domain',
  focusMarkets: ['digital-assets'] as IntelligenceFocusMarket[]
})

export function resolveSourceApplicability(
  sourceId: string,
  overrides?: Partial<IntelligenceSourceApplicability>,
  seeds: SourceApplicabilitySeeds = {}
): IntelligenceSourceApplicability {
  const seed = seeds[sourceId] ?? DEFAULT_SOURCE_APPLICABILITY
  return {
    ...seed,
    ...overrides,
    focusMarkets: overrides?.focusMarkets ?? seed.focusMarkets
  }
}

export function attachSourceApplicability(
  definition: IntelligenceSourceCatalogEntry,
  seeds: SourceApplicabilitySeeds = {}
): IntelligenceSourceDefinition {
  const overrides: Partial<IntelligenceSourceApplicability> = {}
  if (definition.sourceKind) overrides.sourceKind = definition.sourceKind
  if (definition.applicabilityMode) overrides.applicabilityMode = definition.applicabilityMode
  if (definition.focusMarkets?.length) overrides.focusMarkets = definition.focusMarkets
  if (definition.venueScopes?.length) overrides.venueScopes = definition.venueScopes
  if (definition.instrumentScopes?.length) overrides.instrumentScopes = definition.instrumentScopes
  if (definition.dynamicClassification !== undefined) {
    overrides.dynamicClassification = definition.dynamicClassification
  }

  const applicability = resolveSourceApplicability(definition.sourceId, overrides, seeds)

  return {
    ...definition,
    ...applicability
  }
}

export function listCatalogApplicabilitySeeds(seeds: SourceApplicabilitySeeds): Array<{
  sourceId: string
  applicability: IntelligenceSourceApplicability
}> {
  return Object.entries(seeds).map(([sourceId, applicability]) => ({
    sourceId,
    applicability
  }))
}
