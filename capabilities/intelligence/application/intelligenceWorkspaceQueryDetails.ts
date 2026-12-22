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
import type {
  IntelligenceDetailView,
  IntelligenceSentimentAggregateRow,
  IntelligenceTimelineRow,
  IntelligenceWorkspaceAlertRecord,
  IntelligenceWorkspaceFilters,
  IntelligenceWorkspaceTimeRange,
} from './intelligenceWorkspaceQueryTypes'
import type { WorkspaceMatchContext } from './intelligenceWorkspaceQueries'

export function buildTimelineDetail(
  pipeline: IntelligencePipeline,
  cluster: IntelligenceEventCluster | undefined,
  item: IntelligenceItem | undefined,
  translationService: IntelligenceTranslationService | undefined,
  textMode: 'translated' | 'original' | undefined,
  sourceCatalog: IntelligenceWorkspaceSourceCatalog
): IntelligenceDetailView | Promise<IntelligenceDetailView> {
  const revisions = listRevisions(pipeline).filter((revision) => revision.itemId === item?.itemId)
  const latestRevision = revisions.sort((left, right) => right.detectedAt.localeCompare(left.detectedAt))[0]
  const latestAssessment = pipeline
    .listAssessments()
    .filter((assessment) => assessment.itemId === item?.itemId)
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))[0]
  const itemImpacts = item
    ? pipeline.listImpacts().filter((impact) => impact.itemId === item.itemId)
    : []
  const metricEvent = item
    ? pipeline.listMetricEvents().find((entry) => entry.itemId === item.itemId)
    : undefined
  const definition = item ? sourceCatalog.get(item.sourceId) : undefined

  const relatedItems = cluster
    ? pipeline.listItems().filter((entry) => entry.clusterId === cluster.clusterId)
    : item
      ? [item]
      : []

  const base: IntelligenceDetailView = {
    kind: 'timeline',
    clusterId: cluster?.clusterId,
    itemId: item?.itemId,
    title: cluster?.title ?? item?.title ?? '',
    summary: item?.summary,
    originalTitle: cluster?.title ?? item?.title ?? '',
    originalSummary: item?.summary,
    sources: relatedItems.map((entry) => ({
      sourceId: entry.sourceId,
      sourceName: sourceCatalog.get(entry.sourceId)?.displayName ?? entry.sourceId
    })),
    latestRevision: latestRevision
      ? {
          revisionId: latestRevision.revisionId,
          revisionKind: latestRevision.revisionKind,
          detectedAt: latestRevision.detectedAt
        }
      : undefined,
    latestAssessment: latestAssessment
      ? {
          assessmentId: latestAssessment.assessmentId,
          direction: latestAssessment.direction,
          sentimentLabel: latestAssessment.sentimentLabel,
          alertDecision: latestAssessment.alertDecision,
          createdAt: latestAssessment.createdAt
        }
      : undefined,
    impacts: itemImpacts.map((impact) => ({
      direction: impact.direction,
      magnitude: impact.magnitude,
      confidence: impact.confidence,
      scopeType: impact.scopeType,
      scopeKey: impact.scopeKey,
      reasoning: impact.reasoning,
      evidence: parseImpactEvidence(impact.evidenceJson),
      ruleId: impact.ruleId,
      layer: impact.layer
    })),
    metricEvent: metricEvent
      ? {
          metricName: metricEvent.metricName,
          actual: metricEvent.actual,
          forecast: metricEvent.forecast,
          previous: metricEvent.previous,
          unit: metricEvent.unit,
          period: metricEvent.period,
          surpriseDirection: metricEvent.surpriseDirection,
          forecastMissing: metricEvent.comparisonBasis === 'actual-vs-previous' && metricEvent.forecast === undefined
        }
      : undefined,
    sourceReliability: definition?.reliabilityTier,
    rawEvidence: item
      ? [
          {
            rawRecordId: item.primaryRawRecordId,
            payloadFormat: 'rss-item',
            payloadRefType: 'inline',
            payloadHash: item.canonicalDedupeKey.slice(0, 16),
            processingState: item.timelineStatus
          }
        ]
      : undefined
  }

  if (!item || !translationService) return base

  return translationService.resolveDisplayText({ itemId: item.itemId, textMode }).then((display) => {
    if (!display) return base
    return {
      ...base,
      title: display.title,
      summary: display.summary,
      displayTitle: display.title,
      originalTitle: display.originalTitle,
      originalSummary: display.originalSummary,
      translationStatus: display.status,
      translationErrorCode: display.errorCode,
      translatedAt: display.translatedAt
    }
  })
}

export async function enrichTimelineRows(
  rows: IntelligenceTimelineRow[],
  translationService?: IntelligenceTranslationService,
  textMode?: 'translated' | 'original'
): Promise<IntelligenceTimelineRow[]> {
  if (!translationService) return rows
  const displays = await translationService.resolveDisplayTexts({
    itemIds: rows.map((row) => row.itemId),
    textMode
  })
  return rows.map((row) => {
    const display = displays[row.itemId]
    if (!display) return row
    return {
      ...row,
      title: display.title,
      summary: display.summary,
      displayTitle: display.title,
      originalTitle: display.originalTitle,
      translationStatus: display.status
    }
  })
}

export function buildSentimentDetail(pipeline: IntelligencePipeline, aggregateId: string, sourceCatalog: IntelligenceWorkspaceSourceCatalog): IntelligenceDetailView | undefined {
  const aggregate = pipeline.listSentimentAggregates().find((entry) => entry.aggregateId === aggregateId)
  if (!aggregate) return undefined

  const row = toSentimentRow(aggregate)
  const supportingSummary = buildSupportingItemSummaries(pipeline, row.supportingItemIds, sourceCatalog)
  return {
    kind: 'sentiment',
    aggregateId: aggregate.aggregateId,
    title: `${aggregate.scopeType}:${aggregate.scopeKey}`,
    sources: [],
    sentiment: {
      scopeType: aggregate.scopeType,
      scopeKey: aggregate.scopeKey,
      horizon: aggregate.horizon,
      aggregateScore: aggregate.aggregateScore,
      aggregateLabel: aggregate.aggregateLabel,
      supportingItemIds: row.supportingItemIds,
      supportingClusterIds: row.supportingClusterIds,
      supportingItems: supportingSummary.items,
      omittedSupportingItemCount: supportingSummary.omittedCount,
      sourceGroupBreakdown: parseRecord(aggregate.sourceGroupBreakdownJson),
      layerBreakdown: parseRecord(aggregate.layerBreakdownJson),
      directionBreakdown: parseRecord(aggregate.directionBreakdownJson)
    }
  }
}

function buildSupportingItemSummaries(
  pipeline: IntelligencePipeline,
  supportingItemIds: string[],
  sourceCatalog: IntelligenceWorkspaceSourceCatalog
): {
  items: NonNullable<IntelligenceDetailView['sentiment']>['supportingItems']
  omittedCount: number
} {
  const limit = 20
  const selectedIds = supportingItemIds.slice(0, limit)
  const items = pipeline.listItems()
  const impacts = pipeline.listImpacts()

  const summaries = selectedIds
    .map((itemId) => {
      const item = items.find((entry) => entry.itemId === itemId)
      if (!item) return undefined
      const definition = sourceCatalog.get(item.sourceId)
      const itemImpacts = impacts.filter((impact) => impact.itemId === itemId)
      const primaryImpact = pickPrimaryImpact(itemImpacts)
      return {
        itemId,
        title: item.title,
        sourceId: item.sourceId,
        sourceName: definition?.displayName ?? item.sourceId,
        layer: primaryImpact?.layer ?? definition?.intelligenceLayer,
        direction: primaryImpact?.direction,
        impactRuleIds: [...new Set(itemImpacts.map((impact) => impact.ruleId).filter(Boolean))]
      }
    })
    .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))

  return {
    items: summaries,
    omittedCount: Math.max(0, supportingItemIds.length - summaries.length)
  }
}

export function pickPrimaryImpact(impacts: ReturnType<IntelligencePipeline['listImpacts']>) {
  if (impacts.length === 0) return undefined
  return [...impacts].sort((left, right) => right.magnitude * right.confidence - left.magnitude * left.confidence)[0]
}

export function toSentimentRow(aggregate: IntelligenceSentimentAggregate): IntelligenceSentimentAggregateRow {
  return {
    aggregateId: aggregate.aggregateId,
    scopeType: aggregate.scopeType,
    scopeKey: aggregate.scopeKey,
    horizon: aggregate.horizon,
    aggregateScore: aggregate.aggregateScore,
    aggregateLabel: aggregate.aggregateLabel,
    signalCount: aggregate.signalCount,
    supportingItemIds: parseJsonArray(aggregate.supportingItemIdsJson),
    supportingClusterIds: parseJsonArray(aggregate.supportingClusterIdsJson),
    layerBreakdown: parseRecord(aggregate.layerBreakdownJson),
    directionBreakdown: parseRecord(aggregate.directionBreakdownJson),
    updatedAt: aggregate.updatedAt
  }
}

export function passesSentimentFilters(
  aggregate: IntelligenceSentimentAggregate,
  filters: IntelligenceWorkspaceFilters
): boolean {
  if (filters.horizon && aggregate.horizon !== filters.horizon) return false
  if (filters.scopeType && filters.scopeType !== 'all' && aggregate.scopeType !== filters.scopeType) return false
  if (filters.aggregateLabel && filters.aggregateLabel !== 'all' && aggregate.aggregateLabel !== filters.aggregateLabel) {
    return false
  }
  if (filters.symbol && aggregate.scopeKey.toUpperCase() !== filters.symbol.toUpperCase() && aggregate.scopeType !== 'market-wide') {
    return false
  }
  return true
}

export function normalizeFilters(filters: IntelligenceWorkspaceFilters = {}): IntelligenceWorkspaceFilters {
  return {
    timeRange: filters.timeRange ?? '7d',
    sourceGroup: filters.sourceGroup ?? 'all',
    scope: filters.scope ?? 'all',
    symbol: filters.symbol?.trim().toUpperCase() || undefined,
    status: filters.status ?? 'all',
    eventType: filters.eventType ?? 'all',
    alertDecision: filters.alertDecision ?? 'all',
    horizon: filters.horizon ?? '1h',
    scopeType: filters.scopeType ?? 'all',
    aggregateLabel: filters.aggregateLabel ?? 'all',
    limit: filters.limit ?? 50,
    includeBackfill: filters.includeBackfill ?? false,
    layer: filters.layer ?? 'all',
    direction: filters.direction ?? 'all',
    eventFamily: filters.eventFamily ?? 'all',
    sourceReliability: filters.sourceReliability ?? 'all'
  }
}

export function withinTimeRange(timelineAt: string, timeRange: IntelligenceWorkspaceTimeRange = '7d'): boolean {
  if (timeRange === 'all') return true
  const timelineMs = parseTimelineInstant(timelineAt)
  if (!Number.isFinite(timelineMs) || timelineMs <= 0) return false
  const now = Date.now()
  const ranges: Record<Exclude<IntelligenceWorkspaceTimeRange, 'all'>, number> = {
    '24h': 24 * 60 * 60 * 1000,
    '7d': 7 * 24 * 60 * 60 * 1000,
    '30d': 30 * 24 * 60 * 60 * 1000
  }
  return now - timelineMs <= ranges[timeRange]
}

export function itemToMarketEvent(item: IntelligenceItem): NormalizedMarketEvent {
  const marketWideCritical =
    item.sourceCategory === 'exchange-announcement' ||
    item.sourceCategory === 'regulation' ||
    item.sourceCategory === 'macro'

  return {
    id: item.itemId,
    sourceId: item.sourceId,
    sourceType: item.sourceCategory,
    title: item.title,
    summary: item.summary,
    url: item.url,
    publishedAt: item.publishedAt ?? item.detectedAt,
    detectedAt: item.detectedAt,
    category: item.sourceCategory,
    symbols: parseJsonArray(item.symbolsJson),
    assets: parseJsonArray(item.entitiesJson),
    sourceTrust: item.sourceTrust as NormalizedMarketEvent['sourceTrust'],
    marketWideCritical
  }
}

export function findAlert(alerts: IntelligenceWorkspaceAlertRecord[], itemId: string, clusterId?: string) {
  return alerts.find(
    (alert) =>
      alert.correlationId === clusterId ||
      alert.correlationId === itemId ||
      alert.safeFacts.eventId === itemId
  )
}

export function listRevisions(pipeline: IntelligencePipeline): IntelligenceItemRevision[] {
  return pipeline.listRevisions()
}

export function parseJsonArray(value?: string): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

function parseRecord(value?: string): Record<string, number> | undefined {
  if (!value) return undefined
  try {
    return JSON.parse(value) as Record<string, number>
  } catch {
    return undefined
  }
}
