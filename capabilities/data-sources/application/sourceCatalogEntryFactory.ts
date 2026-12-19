import type { IntelligenceSourceCatalogEntry, IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import { attachSourceApplicability, type SourceApplicabilitySeeds } from './sourceCatalogApplicability'
import { defaultEventFamily, defaultImpactScopes, inferDataDomain, inferIntelligenceLayer, inferReliabilityTier } from './sourceCatalogMetadata'

/**
 * 目录条目的构造器（通用机制）：补默认值（层/域/可信度/事件族/影响范围/就绪度），再附着适用范围。
 * 适用性种子由调用方注入（拥有条目的能力/产品）；这里不含任何具体源项条目数据。
 */
export function createSourceCatalogEntryFactory(
  applicabilitySeeds: SourceApplicabilitySeeds = {}
): (input: Partial<IntelligenceSourceCatalogEntry> &
  Pick<
    IntelligenceSourceCatalogEntry,
    'sourceId' | 'displayName' | 'sourceGroup' | 'adapterType' | 'category' | 'parserStrategy' | 'adapterConfig'
  >) => IntelligenceSourceDefinition {
  return (input) => {
    const intelligenceLayer = input.intelligenceLayer ?? inferIntelligenceLayer(input.sourceGroup, input.category)
    const dataDomain = input.dataDomain ?? inferDataDomain(input.category)
    const reliabilityTier = input.reliabilityTier ?? inferReliabilityTier(input.adapterType)
    const eventFamily = defaultEventFamily(input.eventFamily, input.adapterType)
    const supportedImpactScopes = input.supportedImpactScopes ?? defaultImpactScopes(intelligenceLayer)
    const readiness = input.readiness ?? 'live'
    const supportsRunNow =
      readiness === 'planned' || readiness === 'fixture-ready' ? false : (input.supportsRunNow ?? true)

    return attachSourceApplicability({
      executionMode: 'polling',
      authMode: 'none',
      trustLevel: 'high',
      language: 'en',
      defaultCollectionPreset: 'balanced',
      defaultRetentionMode: 'balanced',
      defaultScopePolicy: 'watchlist-priority',
      supportsSentiment: true,
      supportsRunNow,
      supportsReplay: true,
      collectionOwner: 'adapter',
      sourceSpecificFields: [],
      visibility: 'visible',
      ...input,
      intelligenceLayer,
      dataDomain,
      reliabilityTier,
      eventFamily,
      supportedImpactScopes,
      readiness,
      readinessNote: input.readinessNote
    }, applicabilitySeeds)
  }
}
