import type { RuntimeStateRecord } from '@platform/jobs'

import { compareIsoTime, isVisibleAsOf, VISIBLE_AT } from './asOfVisibility'

/**
 * 公共只读「截至」投影：来源覆盖率（`sourceCoverage`）。
 *
 * 依赖的领域判读（新鲜度阈值、退市源）由调用方注入，shared-contracts 不 import 任何能力包。
 */
export const MARKET_INTELLIGENCE_QUERY_CAVEATS = {
  insufficientSourceCoverage: 'insufficient-source-coverage',
  sourceStale: 'source-stale',
  sourceFailedBeforeAsOf: 'source-failed-before-as-of',
  sourcePendingFirstCollection: 'source-pending-first-collection',
  sentimentNotComputedAsOf: 'sentiment-not-computed-as-of',
  impactNotComputedAsOf: 'impact-not-computed-as-of',
  eventDetectedAfterActionTime: 'event-detected-after-action-time',
  lowConfidenceAggregation: 'low-confidence-aggregation',
  fixtureOnlySourceExcluded: 'fixture-only-source-excluded',
  plannedSourceUnavailable: 'planned-source-unavailable',
  /**
   * A source whose only granularity is an official daily close. FRED's rate series are one
   * observation per trading day, so a conclusion may use them for a level and a day-over-day change
   * but never to explain an intraday move.
   */
  officialDailyClose: 'official-daily-close',
  scopeResolvedByAssetFallback: 'scope-resolved-by-asset-fallback',
  explicitWindowOverrodeLookback: 'explicit-window-overrode-lookback',
  maxItemsTruncated: 'max-items-truncated',
  evidenceNotVisibleAsOf: 'evidence-not-visible-as-of',
  invalidVisibleTimestamp: 'invalid-visible-timestamp'
} as const

export type MarketIntelligenceQueryCaveat =
  (typeof MARKET_INTELLIGENCE_QUERY_CAVEATS)[keyof typeof MARKET_INTELLIGENCE_QUERY_CAVEATS]

export type SourceCoverageAsOf = {
  sourceId: string
  sourceKind: string
  layer: string
  focusMarkets: string[]
  readiness: 'live' | 'fixture-ready' | 'planned'
  productionState:
    | 'fresh'
    | 'stale'
    | 'pending'
    | 'failed'
    | 'disabled'
    | 'fixture-only'
    | 'planned'
    | 'unknown'
  includedInResult: boolean
  latestSuccessAt?: string
  latestFailureAt?: string
  latestVisibleItemAt?: string
  confidence: number
  caveats: MarketIntelligenceQueryCaveat[]
}

export type SourceCoverageDefinition = Readonly<{
  sourceId: string
  sourceKind?: string
  sourceGroup?: string
  intelligenceLayer?: string
  focusMarkets?: readonly string[]
  readiness?: 'live' | 'fixture-ready' | 'planned'
  adapterConfig?: Record<string, unknown>
}>

export type SourceCoverageItem = Readonly<{
  sourceId: string
  detectedAt: string
}>

export type SourceCoverageInput = Readonly<{
  definitions: readonly SourceCoverageDefinition[]
  runtimeStates: readonly RuntimeStateRecord[]
  items: readonly SourceCoverageItem[]
  asOf: string
  enabledSourceIds?: ReadonlySet<string>
  includedSourceIds?: ReadonlySet<string>
}>

export type SourceCoveragePolicy = Readonly<{
  isSourceStale: (input: {
    sourceId: string
    adapterConfig?: Record<string, unknown>
    lastSuccessAt: string
    asOf: string
  }) => boolean
  isRetiredSource: (sourceId: string) => boolean
}>

export function buildSourceCoverageAsOf(
  input: SourceCoverageInput,
  policy: SourceCoveragePolicy
): SourceCoverageAsOf[] {
  const statesBySource = new Map<string, RuntimeStateRecord>()
  for (const state of input.runtimeStates) {
    if (state.resourceId) {
      statesBySource.set(state.resourceId, state)
    }
  }

  return input.definitions
    .filter((definition) => !policy.isRetiredSource(definition.sourceId))
    .map((definition) =>
      buildOneSourceCoverage({
        definition,
        state: statesBySource.get(definition.sourceId),
        items: input.items,
        asOf: input.asOf,
        enabled: input.enabledSourceIds ? input.enabledSourceIds.has(definition.sourceId) : true,
        includedInResult: input.includedSourceIds ? input.includedSourceIds.has(definition.sourceId) : false,
        policy
      })
    )
}

function buildOneSourceCoverage(input: {
  definition: SourceCoverageDefinition
  state?: RuntimeStateRecord
  items: readonly SourceCoverageItem[]
  asOf: string
  enabled: boolean
  includedInResult: boolean
  policy: SourceCoveragePolicy
}): SourceCoverageAsOf {
  const caveats: MarketIntelligenceQueryCaveat[] = []
  const readiness = input.definition.readiness ?? 'live'
  const visibleItems = input.items.filter(
    (item) =>
      item.sourceId === input.definition.sourceId &&
      isVisibleAsOf(VISIBLE_AT.item(item), input.asOf)
  )
  const latestVisibleItemAt = visibleItems
    .map((item) => item.detectedAt)
    .sort((left, right) => compareIsoTime(right, left))[0]

  const lastSuccessAt =
    input.state?.lastSuccessAt && isVisibleAsOf(input.state.lastSuccessAt, input.asOf)
      ? input.state.lastSuccessAt
      : undefined
  const lastFailureAt =
    input.state?.lastFailureAt && isVisibleAsOf(input.state.lastFailureAt, input.asOf)
      ? input.state.lastFailureAt
      : undefined

  if (input.state?.updatedAt && !isVisibleAsOf(input.state.updatedAt, input.asOf)) {
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceStale)
  }

  let productionState: SourceCoverageAsOf['productionState'] = 'unknown'
  if (readiness === 'planned') {
    productionState = 'planned'
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.plannedSourceUnavailable)
  } else if (readiness === 'fixture-ready') {
    productionState = 'fixture-only'
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.fixtureOnlySourceExcluded)
  } else if (!input.enabled) {
    productionState = 'disabled'
  } else if (lastFailureAt && (!lastSuccessAt || compareIsoTime(lastFailureAt, lastSuccessAt) > 0)) {
    productionState = 'failed'
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceFailedBeforeAsOf)
  } else if (!lastSuccessAt) {
    productionState = 'pending'
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourcePendingFirstCollection)
  } else if (
    input.policy.isSourceStale({
      sourceId: input.definition.sourceId,
      ...(input.definition.adapterConfig === undefined ? {} : { adapterConfig: input.definition.adapterConfig }),
      lastSuccessAt,
      asOf: input.asOf
    })
  ) {
    productionState = 'stale'
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.sourceStale)
  } else {
    productionState = 'fresh'
  }

  const confidence = productionState === 'fresh' ? 0.9 : productionState === 'stale' ? 0.5 : 0.2

  return {
    sourceId: input.definition.sourceId,
    sourceKind: input.definition.sourceKind ?? input.definition.sourceGroup ?? '',
    layer: input.definition.intelligenceLayer ?? 'industry',
    focusMarkets: [...(input.definition.focusMarkets ?? [])],
    readiness,
    productionState,
    includedInResult: input.includedInResult,
    latestSuccessAt: lastSuccessAt,
    latestFailureAt: lastFailureAt,
    latestVisibleItemAt,
    confidence,
    caveats: [...new Set(caveats)]
  }
}

export function summarizeSourceCoverage(sources: readonly SourceCoverageAsOf[]): {
  freshCount: number
  staleCount: number
  failedCount: number
  pendingCount: number
  fixtureOnlyCount: number
  plannedCount: number
} {
  return {
    freshCount: sources.filter((source) => source.productionState === 'fresh').length,
    staleCount: sources.filter((source) => source.productionState === 'stale').length,
    failedCount: sources.filter((source) => source.productionState === 'failed').length,
    pendingCount: sources.filter((source) => source.productionState === 'pending').length,
    fixtureOnlyCount: sources.filter((source) => source.productionState === 'fixture-only').length,
    plannedCount: sources.filter((source) => source.productionState === 'planned').length
  }
}
