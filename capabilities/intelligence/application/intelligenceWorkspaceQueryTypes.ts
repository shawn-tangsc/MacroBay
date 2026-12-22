import type {
  IntelligenceDataDomain,
  IntelligenceEventFamily,
  IntelligenceImpactDirection,
  IntelligenceItemRevision,
  IntelligenceLayer,
  IntelligencePipeline,
  IntelligenceReliabilityTier,
  IntelligenceSourceCoverageView,
  IntelligenceSourceGroup,
  IntelligenceSourceProfile,
  IntelligenceSourcesService,
  IntelligenceTranslationService,
  IntelligenceTranslationStatus,
  SafeRawRecordSummary
} from '@capabilities/data-sources'
import { isDefillamaStablecoinRetiredPath, resolveSourceFreshnessStatus } from '@capabilities/data-sources'
import type { EventMatch, IntelligenceTimelineFilter, NormalizedMarketEvent } from '@capabilities/event-watch/browser'
import type { IntelligenceAssessment } from '../schema/intelligenceAssessment'
import type { IntelligenceEventCluster, IntelligenceItem } from '../schema/intelligenceItem'
import type { IntelligenceSentimentAggregate, IntelligenceSentimentHorizon, IntelligenceSentimentLabel, IntelligenceSentimentScope } from '../schema/intelligenceSentiment'
import { parseImpactEvidence } from '../schema/intelligenceImpact'
import { type IntelligenceAssessmentStatus } from '../judgement/intelligenceItemLabels'
import { compareTimelineTimestamps, isBackfillItem, parseProcessingLabels, parseTimelineInstant, resolveEffectivePublishedAt, resolveTimelineTimestamp, sanitizeIntelligenceText } from '../judgement/intelligenceItemLabels'
import { buildLayerDesk, buildWorkspaceStatus, type IntelligenceLayerDeskColumn, type IntelligenceWorkspaceSourceCatalog, type IntelligenceWorkspaceStatusView } from './intelligenceWorkspaceStatus'

/** 源目录与来源覆盖由产品装配注入：能力包不读产品的源注册表，也不 import macro-research（会成环）。 */
export type IntelligenceWorkspaceSourcePorts = Readonly<{
  sourceCatalog: IntelligenceWorkspaceSourceCatalog
  buildSourceCoverage: (input: Readonly<{
    profileById: Map<string, IntelligenceSourceProfile>
    pipeline: IntelligencePipeline
  }>) => IntelligenceSourceCoverageView[]
}>

export type IntelligenceWorkspaceView = 'overview' | 'timeline' | 'sentiment'

export type IntelligenceWorkspaceAlertRecord = {
  id: string
  correlationId?: string
  status: 'notify' | 'timeline-only' | 'suppressed'
  createdAt: string
  safeFacts: { eventId?: string }
}

export type IntelligenceWorkspaceTimeRange = '24h' | '7d' | '30d' | 'all'

export type IntelligenceWorkspaceFilters = {
  timeRange?: IntelligenceWorkspaceTimeRange
  sourceGroup?: IntelligenceSourceGroup | 'all'
  scope?: IntelligenceTimelineFilter
  symbol?: string
  status?: string
  eventType?: string
  alertDecision?: 'notify' | 'timeline-only' | 'suppress' | 'none' | 'all'
  horizon?: IntelligenceSentimentHorizon
  scopeType?: IntelligenceSentimentScope | 'all'
  aggregateLabel?: IntelligenceSentimentLabel | 'all'
  limit?: number
  includeBackfill?: boolean
  layer?: IntelligenceLayer | 'all'
  direction?: IntelligenceImpactDirection | 'all'
  eventFamily?: IntelligenceEventFamily | 'all'
  sourceReliability?: IntelligenceReliabilityTier | 'all'
}

export type IntelligenceTimelineRow = {
  rowId: string
  identityKind: 'cluster' | 'item'
  clusterId?: string
  itemId: string
  sourceId: string
  sourceName: string
  sourceGroup: IntelligenceSourceGroup | 'unknown'
  eventType: string
  title: string
  summary?: string
  displayTitle?: string
  originalTitle?: string
  translationStatus?: IntelligenceTranslationStatus
  publishedAt?: string
  detectedAt: string
  displayAt?: string
  timelineAt?: string
  isBackfill?: boolean
  assessmentStatus?: IntelligenceAssessmentStatus
  assessmentErrorCode?: string
  symbols: string[]
  alertStatus: 'suppressed' | 'timeline-only' | 'notify' | 'none'
  hasRevision: boolean
  clusterStatus?: IntelligenceEventCluster['status']
  relevance: EventMatch['relevance']
  match: EventMatch
  intelligenceLayer?: IntelligenceLayer
  dataDomain?: IntelligenceDataDomain
  eventFamily?: IntelligenceEventFamily
  direction?: IntelligenceImpactDirection
  magnitude?: number
  confidence?: number
  impactReason?: string
  impactScope?: string
  sourceReliability?: IntelligenceReliabilityTier
}

export type IntelligenceSentimentAggregateRow = {
  aggregateId: string
  scopeType: IntelligenceSentimentScope
  scopeKey: string
  horizon: IntelligenceSentimentHorizon
  aggregateScore: number
  aggregateLabel: IntelligenceSentimentLabel
  signalCount: number
  supportingItemIds: string[]
  supportingClusterIds: string[]
  layerBreakdown?: Record<string, number>
  directionBreakdown?: Record<string, number>
  updatedAt: string
}

export type IntelligenceOverviewView = {
  status: IntelligenceWorkspaceStatusView
  layerDesk: IntelligenceLayerDeskColumn[]
  sourceCoverage: IntelligenceSourceCoverageView[]
  recentEvents: IntelligenceTimelineRow[]
}

export type IntelligenceDetailView = {
  kind: 'timeline' | 'sentiment'
  clusterId?: string
  itemId?: string
  aggregateId?: string
  title: string
  summary?: string
  displayTitle?: string
  originalTitle?: string
  originalSummary?: string
  translationStatus?: IntelligenceTranslationStatus
  translationErrorCode?: string
  translatedAt?: string
  sources: Array<{ sourceId: string; sourceName: string }>
  latestRevision?: {
    revisionId: string
    revisionKind: IntelligenceItemRevision['revisionKind']
    detectedAt: string
  }
  latestAssessment?: {
    assessmentId: string
    direction?: string
    sentimentLabel?: string
    alertDecision: IntelligenceAssessment['alertDecision']
    createdAt: string
  }
  rawEvidence?: Array<{
    rawRecordId: string
    payloadFormat: string
    payloadRefType: string
    payloadHash: string
    processingState: string
  }>
  sentiment?: {
    scopeType: IntelligenceSentimentScope
    scopeKey: string
    horizon: IntelligenceSentimentHorizon
    aggregateScore: number
    aggregateLabel: IntelligenceSentimentLabel
    supportingItemIds: string[]
    supportingClusterIds: string[]
    supportingItems: Array<{
      itemId: string
      title: string
      sourceId: string
      sourceName: string
      layer?: IntelligenceLayer
      direction?: IntelligenceImpactDirection
      impactRuleIds: string[]
    }>
    omittedSupportingItemCount: number
    sourceGroupBreakdown?: Record<string, number>
    layerBreakdown?: Record<string, number>
    directionBreakdown?: Record<string, number>
  }
  impacts?: Array<{
    direction: IntelligenceImpactDirection
    magnitude: number
    confidence: number
    scopeType: string
    scopeKey: string
    reasoning: string
    evidence: ReturnType<typeof parseImpactEvidence>
    ruleId: string
    layer?: IntelligenceLayer
  }>
  metricEvent?: {
    metricName: string
    actual: number
    forecast?: number
    previous?: number
    unit?: string
    period?: string
    surpriseDirection: string
    forecastMissing?: boolean
  }
  sourceReliability?: IntelligenceReliabilityTier
}

export type IntelligenceOperationsHealthView = {
  sources: Array<{
    sourceId: string
    sourceName: string
    runtimeStatus: import('@capabilities/data-sources').IntelligenceSourceFreshnessStatus
    workerStatus?: string
    lastSuccessAt?: string
    lastFailureAt?: string
    consecutiveFailures: number
    lastRunSummary?: string
  }>
}

export type IntelligenceWorkspaceState = {
  activeView: IntelligenceWorkspaceView
  filters: IntelligenceWorkspaceFilters
  overview: IntelligenceOverviewView
  timelineRows: IntelligenceTimelineRow[]
  sentimentRows: IntelligenceSentimentAggregateRow[]
  updatedAt: string
}
