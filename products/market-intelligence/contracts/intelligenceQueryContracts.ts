/**
 * Public Market Intelligence query contracts.
 * Cross-product consumers must import from this module only.
 */

export const MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION = 1

export const MARKET_INTELLIGENCE_QUERY_TYPES = {
  sentimentSnapshot: 'query_sentiment_snapshot',
  sentimentSeries: 'query_sentiment_series',
  relatedEvents: 'query_related_events',
  impactTimeline: 'query_impact_timeline',
  sourceHealth: 'get_source_health',
  evidenceExcerpt: 'get_evidence_excerpt',
  fearGreedSnapshot: 'query_fear_greed_snapshot',
  fundingRateHistory: 'query_funding_rate_history',
  capitalConditionsSnapshot: 'query_capital_conditions_snapshot'
} as const

export type MarketIntelligenceQueryType =
  (typeof MARKET_INTELLIGENCE_QUERY_TYPES)[keyof typeof MARKET_INTELLIGENCE_QUERY_TYPES]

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

export type MarketIntelligenceQueryScope = {
  canonicalInstrumentId?: string
  venue?: string
  symbol?: string
  asset?: string
  sector?: string
  market?: string
}

export type MarketIntelligenceQueryFilters = {
  layers?: Array<'macro' | 'industry' | 'asset' | 'exchange' | 'project' | 'infrastructure'>
  sourceIds?: string[]
  directions?: Array<'bullish' | 'bearish' | 'neutral' | 'mixed'>
  minConfidence?: number
  horizon?: '15m' | '1h' | '4h' | '24h'
}

export type MarketIntelligenceTimeBoundQueryInput = {
  asOf: string
  from?: string
  to?: string
  lookbackWindowMs?: number
  maxItems?: number
  scope?: MarketIntelligenceQueryScope
  filters?: MarketIntelligenceQueryFilters
}

export type EvidenceExcerptQueryInput = {
  asOf: string
  evidenceRefId?: string
  itemId?: string
  impactId?: string
  clusterId?: string
  maxExcerptChars?: number
}

/* 恐惧与贪婪快照的形状与档位口径已随能力包迁入 `capabilities/sentiment/contracts/`（S5 后整包迁移 ①）；
   这里保留转发壳到 C8，消费者这一轮一行不改。 */
export {
  fearGreedBucketTone,
  fearGreedSnapshotPolicy,
  isCanonicalFearGreedSnapshotTime,
  isFearGreedSnapshotScore,
  resolveFearGreedSnapshotBucket
} from '@capabilities/sentiment/browser'
export type {
  FearGreedSnapshotBucket,
  FearGreedSnapshotQueryInput,
  FearGreedSnapshotResult
} from '@capabilities/sentiment/browser'

export type {
  CapitalConditionsSnapshotQueryInput,
  CapitalConditionsSnapshotResult,
  EtfProjection,
  EtfPublicAssetSnapshot,
  EtfPublicFlow,
  EtfPublicSnapshot
} from '@capabilities/funds-ledger/browser'

// The capital-conditions DTOs and their validators live in their own module since this barrel crossed
// its size budget; the public surface is unchanged, so consumers keep importing from here.
export {
  capitalConditionsDailyFlowPolicy,
  capitalConditionsSnapshotPolicy,
  etfPublicSnapshotPolicy,
  isCanonicalCapitalConditionsSnapshotTime,
  isCanonicalEtfPublicTime,
  isValidCapitalConditionsDailyFlows,
  isValidEtfPublicSnapshot,
  isVisibleEtfPublicSnapshot,
  isWithinCapitalConditionsSnapshotDtoBudget,
  isWithinEtfPublicSnapshotDtoBudget,
  toEtfPublicSnapshot
} from './capitalConditionsQueryContracts'
export { isWithinUtf8JsonBudget } from '@platform/contracts/queryDtoBudget'
// 资金费率读口的形状与策略随 derivatives 进了能力包：渲染层从 @capabilities/derivatives/ui 取，
// 主进程从 @capabilities/derivatives 取；这里只保留类型转发，不再带运行时值（否则渲染层 bundle 会拖进 node:sqlite）。
export type {
  FundingRateDayCloses,
  FundingRateHistoryPoint,
  FundingRateHistoryQueryInput,
  FundingRateHistoryResult
} from './fundingRateHistoryContracts'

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

export type AgentSafeEvidenceRef = {
  evidenceRefId: string
  sourceId: string
  itemId?: string
  impactId?: string
  clusterId?: string
  schemaVersion: number
  occurredAt?: string
  publishedAt?: string
  detectedAt: string
  computedAt?: string
  visibleAt: string
  rendererSafeSummary: string
  excerptHash?: string
  /** The public page behind the evidence, when the projection knows one. Never model-facing. */
  sourceUrl?: string
  caveats: MarketIntelligenceQueryCaveat[]
}

export type SentimentSnapshotData = {
  status: 'available' | 'unknown'
  scopeType: string
  scopeKey: string
  horizon: '15m' | '1h' | '4h' | '24h'
  score?: number
  label?: 'positive' | 'negative' | 'neutral' | 'mixed'
  computedAt?: string
  supportingImpactCount: number
  supportingItemCount: number
  supportingClusterCount: number
  layerBreakdown?: Record<string, unknown>
  directionBreakdown?: Record<string, unknown>
}

export type SentimentSeriesData = {
  points: Array<{
    pointAsOf: string
    status: 'available' | 'unknown'
    score?: number
    label?: 'positive' | 'negative' | 'neutral' | 'mixed'
    confidence: number
    supportingImpactCount: number
    caveats: MarketIntelligenceQueryCaveat[]
  }>
}

export type PublicImpactView = {
  impactId: string
  itemId: string
  clusterId?: string
  sourceId: string
  layer: string
  direction: 'bullish' | 'bearish' | 'neutral' | 'mixed'
  magnitude: 1 | 2 | 3 | 4 | 5
  confidence: number
  horizon: 'intraday' | '1d' | '1w' | '1m'
  affectedScopes: Array<{ type: string; id: string }>
  reasoning: string
  ruleId: string
  ruleVersion: string
  occurredAt?: string
  publishedAt?: string
  detectedAt: string
  computedAt: string
  visibleAt: string
  evidenceRefs: AgentSafeEvidenceRef[]
}

export type RelatedEventsData = {
  events: Array<{
    eventRefId: string
    itemId: string
    clusterId?: string
    sourceId: string
    layer: string
    eventType: string
    title: string
    summary?: string
    occurredAt?: string
    publishedAt?: string
    detectedAt: string
    visibleAt: string
    impacts: PublicImpactView[]
    evidenceRefs: AgentSafeEvidenceRef[]
    caveats: MarketIntelligenceQueryCaveat[]
  }>
}

export type ImpactTimelineData = {
  impacts: PublicImpactView[]
}

export type SourceHealthData = {
  sources: SourceCoverageAsOf[]
  summary: {
    freshCount: number
    staleCount: number
    failedCount: number
    pendingCount: number
    fixtureOnlyCount: number
    plannedCount: number
  }
}

export type EvidenceExcerptResult = {
  evidenceRef: AgentSafeEvidenceRef
  title: string
  excerpt?: string
  sourceUrl?: string
  language?: string
  translated?: boolean
}

export type MarketIntelligenceQueryResult<TData> = {
  schemaVersion: number
  queryId: string
  queryType: MarketIntelligenceQueryType
  asOf: string
  servedAt: string
  resultHash: string
  scope: MarketIntelligenceQueryScope
  timeWindow: {
    from?: string
    to: string
    lookbackWindowMs?: number
  }
  confidence: number
  caveats: MarketIntelligenceQueryCaveat[]
  sourceCoverage: SourceCoverageAsOf[]
  evidenceRefs: AgentSafeEvidenceRef[]
  data: TData
}

/* ------------------------------------------------------------------ *
 * 恐惧与防跌溢价（情绪 + 期权偏斜）一张卡：形状已迁入能力包，这里只转发到 C8
 * ------------------------------------------------------------------ */
export type {
  DvolCardSection,
  DvolReadingView,
  FearGreedCardSection,
  FearGreedSeriesPoint,
  OptionSkewCardSection,
  OptionSkewDirection,
  OptionSkewSeriesPoint,
  SentimentOptionsCardQueryInput,
  SentimentOptionsCardResult,
  SentimentOptionsWindowDays,
  VixCardSection,
  VixSeriesPoint
} from '@capabilities/sentiment/browser'
