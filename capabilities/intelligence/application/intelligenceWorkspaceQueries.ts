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
import { isTimelineRelevant, matchMarketEvent } from '../judgement/symbolExposureMatcher'
import { buildLayerDesk, buildWorkspaceStatus, type IntelligenceLayerDeskColumn, type IntelligenceWorkspaceSourceCatalog, type IntelligenceWorkspaceStatusView } from './intelligenceWorkspaceStatus'

import type {
  IntelligenceDetailView,
  IntelligenceOverviewView,
  IntelligenceOperationsHealthView,
  IntelligenceSentimentAggregateRow,
  IntelligenceTimelineRow,
  IntelligenceWorkspaceAlertRecord,
  IntelligenceWorkspaceFilters,
  IntelligenceWorkspaceSourcePorts,
  IntelligenceWorkspaceState,
  IntelligenceWorkspaceView,
} from './intelligenceWorkspaceQueryTypes'
import {
  buildSentimentDetail,
  buildTimelineDetail,
  enrichTimelineRows,
  findAlert,
  itemToMarketEvent,
  listRevisions,
  normalizeFilters,
  parseJsonArray,
  passesSentimentFilters,
  pickPrimaryImpact,
  toSentimentRow,
  withinTimeRange
} from './intelligenceWorkspaceQueryDetails'

export type {
  IntelligenceWorkspaceSourcePorts,
  IntelligenceWorkspaceView,
  IntelligenceWorkspaceAlertRecord,
  IntelligenceWorkspaceTimeRange,
  IntelligenceWorkspaceFilters,
  IntelligenceTimelineRow,
  IntelligenceSentimentAggregateRow,
  IntelligenceOverviewView,
  IntelligenceDetailView,
  IntelligenceOperationsHealthView,
  IntelligenceWorkspaceState,
} from './intelligenceWorkspaceQueryTypes'

const OPERATIONAL_EVENT_TYPES = new Set(['collection-run', 'worker-heartbeat', 'archive-job', 'runtime-log'])

export function createIntelligenceWorkspaceQueries(deps: {
  pipeline: IntelligencePipeline
  sourcesService: IntelligenceSourcesService
  translationService?: IntelligenceTranslationService
  listLegacyEvents?: (limit?: number) => Promise<NormalizedMarketEvent[]>
} & IntelligenceWorkspaceSourcePorts) {
  return {
    getWorkspaceState(input: {
      view?: IntelligenceWorkspaceView
      filters?: IntelligenceWorkspaceFilters
      matchContext: WorkspaceMatchContext
    }): IntelligenceWorkspaceState {
      const filters = normalizeFilters(input.filters)
      const timelineRows = buildTimelineRows(deps, filters, input.matchContext)
      const sentimentRows = buildSentimentRows(deps.pipeline, filters)
      const broadTimelineCount = buildTimelineRows(deps, broadenFilters(filters), input.matchContext).length

      return {
        activeView: input.view ?? 'overview',
        filters,
        overview: buildOverview(deps, filters, timelineRows, sentimentRows, new Map(), broadTimelineCount),
        timelineRows,
        sentimentRows,
        updatedAt: new Date().toISOString()
      }
    },

    async getWorkspaceStateAsync(input: {
      view?: IntelligenceWorkspaceView
      filters?: IntelligenceWorkspaceFilters
      matchContext: WorkspaceMatchContext
      textMode?: 'translated' | 'original'
    }): Promise<IntelligenceWorkspaceState> {
      const profiles = await deps.sourcesService.listProfiles()
      const profileById = new Map(profiles.map((profile) => [profile.sourceId, profile]))
      const filters = normalizeFilters(input.filters)
      const timelineRows = await enrichTimelineRows(
        buildTimelineRows(deps, filters, input.matchContext),
        deps.translationService,
        input.textMode
      )
      const sentimentRows = buildSentimentRows(deps.pipeline, filters)
      const broadTimelineCount = buildTimelineRows(deps, broadenFilters(filters), input.matchContext).length

      return {
        activeView: input.view ?? 'overview',
        filters,
        overview: buildOverview(
          deps,
          filters,
          timelineRows,
          sentimentRows,
          profileById,
          broadTimelineCount
        ),
        timelineRows,
        sentimentRows,
        updatedAt: new Date().toISOString()
      }
    },

    async getTimeline(
      filters: IntelligenceWorkspaceFilters,
      matchContext: WorkspaceMatchContext,
      textMode?: 'translated' | 'original'
    ): Promise<IntelligenceTimelineRow[]> {
      return enrichTimelineRows(
        buildTimelineRows(deps, normalizeFilters(filters), matchContext),
        deps.translationService,
        textMode
      )
    },

    getSentimentAggregates(filters: IntelligenceWorkspaceFilters): IntelligenceSentimentAggregateRow[] {
      return buildSentimentRows(deps.pipeline, normalizeFilters(filters))
    },

    async getDetail(input: {
      clusterId?: string
      itemId?: string
      aggregateId?: string
      textMode?: 'translated' | 'original'
    }): Promise<IntelligenceDetailView | undefined> {
      if (input.aggregateId) {
        return buildSentimentDetail(deps.pipeline, input.aggregateId, deps.sourceCatalog)
      }

      const cluster = input.clusterId
        ? deps.pipeline.listClusters().find((entry) => entry.clusterId === input.clusterId)
        : undefined
      const item =
        deps.pipeline.listItems().find((entry) => entry.itemId === input.itemId) ??
        (cluster ? deps.pipeline.listItems().find((entry) => entry.itemId === cluster.primaryItemId) : undefined)

      if (!item && !cluster) return undefined
      return await buildTimelineDetail(deps.pipeline, cluster, item, deps.translationService, input.textMode, deps.sourceCatalog)
    },

    async getOperationsHealth(): Promise<IntelligenceOperationsHealthView> {
      const [definitions, profiles] = await Promise.all([
        Promise.resolve(deps.sourcesService.listDefinitions()),
        deps.sourcesService.listProfiles()
      ])
      const profileById = new Map(profiles.map((profile) => [profile.sourceId, profile]))
      const sources = definitions
        .filter((definition) => !isDefillamaStablecoinRetiredPath(definition.sourceId))
        .map((definition) => {
          const profile = profileById.get(definition.sourceId)
          const enabled = profile?.enabled ?? false
          const pipelineHealth = deps.pipeline.getHealth(definition.sourceId)
          return {
            sourceId: definition.sourceId,
            sourceName: definition.displayName,
            runtimeStatus: resolveSourceFreshnessStatus(enabled, pipelineHealth),
            lastSuccessAt: pipelineHealth?.lastSuccessAt,
            lastFailureAt: pipelineHealth?.lastFailureAt,
            consecutiveFailures: pipelineHealth?.consecutiveFailures ?? 0,
            lastRunSummary: pipelineHealth?.lastRunSummary
          }
        })
      return { sources }
    }
  }
}

function buildTimelineRows(
  deps: {
    pipeline: IntelligencePipeline
    listLegacyEvents?: (limit?: number) => Promise<NormalizedMarketEvent[]>
    sourceCatalog: IntelligenceWorkspaceSourceCatalog
  },
  filters: IntelligenceWorkspaceFilters,
  matchContext: WorkspaceMatchContext
): IntelligenceTimelineRow[] {
  const clusters = deps.pipeline.listClusters()
  const items = deps.pipeline.listItems()
  const revisions = listRevisions(deps.pipeline)
  const rows: IntelligenceTimelineRow[] = []
  const consumedItems = new Set<string>()

  for (const cluster of clusters.sort((left, right) =>
    compareTimelineTimestamps(
      resolveTimelineTimestamp({
        publishedAt: left.lastPublishedAt,
        detectedAt: left.lastDetectedAt
      }),
      resolveTimelineTimestamp({
        publishedAt: right.lastPublishedAt,
        detectedAt: right.lastDetectedAt
      })
    )
  )) {
    const primaryItem = items.find((item) => item.itemId === cluster.primaryItemId)
    if (!primaryItem) continue
    if (OPERATIONAL_EVENT_TYPES.has(primaryItem.eventType)) continue

    const row = toTimelineRow(primaryItem, cluster, revisions, matchContext, deps.pipeline, deps.sourceCatalog)
    if (!passesFilters(row, filters, matchContext)) continue
    rows.push(row)
    consumedItems.add(primaryItem.itemId)
    items.filter((item) => item.clusterId === cluster.clusterId).forEach((item) => consumedItems.add(item.itemId))
  }

  for (const item of items.sort((left, right) =>
    compareTimelineTimestamps(resolveTimelineTimestamp(left), resolveTimelineTimestamp(right))
  )) {
    if (consumedItems.has(item.itemId)) continue
    if (item.clusterId) continue
    if (OPERATIONAL_EVENT_TYPES.has(item.eventType)) continue

    const row = toTimelineRow(item, undefined, revisions, matchContext, deps.pipeline, deps.sourceCatalog)
    if (!passesFilters(row, filters, matchContext)) continue
    rows.push(row)
  }

  return rows
    .sort((left, right) => compareTimelineTimestamps(left.timelineAt, right.timelineAt))
    .slice(0, filters.limit ?? 50)
}

function buildSentimentRows(
  pipeline: IntelligencePipeline,
  filters: IntelligenceWorkspaceFilters
): IntelligenceSentimentAggregateRow[] {
  return pipeline
    .listSentimentAggregates()
    .filter((aggregate) => passesSentimentFilters(aggregate, filters))
    .map(toSentimentRow)
    .filter((row) => row.signalCount > 0)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, filters.limit ?? 50)
}

function buildOverview(
  deps: {
    pipeline: IntelligencePipeline
    sourcesService: IntelligenceSourcesService
  } & IntelligenceWorkspaceSourcePorts,
  filters: IntelligenceWorkspaceFilters,
  timelineRows: IntelligenceTimelineRow[],
  sentimentRows: IntelligenceSentimentAggregateRow[],
  profileById: Map<string, IntelligenceSourceProfile> = new Map(),
  totalTimelineCount = timelineRows.length
): IntelligenceOverviewView {
  const status = buildWorkspaceStatus({
    filters,
    timelineRows,
    sentimentRows,
    profileById,
    pipeline: deps.pipeline,
    totalTimelineCount,
    sourceCatalog: deps.sourceCatalog
  })

  return {
    status,
    layerDesk: buildLayerDesk({
      timelineRows,
      profileById,
      pipeline: deps.pipeline,
      sourceCatalog: deps.sourceCatalog
    }),
    sourceCoverage: deps.buildSourceCoverage({
      profileById,
      pipeline: deps.pipeline
    }),
    recentEvents: timelineRows.slice(0, 8)
  }
}

function broadenFilters(filters: IntelligenceWorkspaceFilters): IntelligenceWorkspaceFilters {
  return {
    ...filters,
    sourceGroup: 'all',
    scope: 'all',
    symbol: undefined,
    layer: 'all',
    direction: 'all',
    eventFamily: 'all',
    sourceReliability: 'all',
    alertDecision: 'all',
    status: 'all',
    eventType: 'all',
    limit: 500
  }
}

export type WorkspaceMatchContext = {
  monitoringScope: Parameters<typeof matchMarketEvent>[1]
  matchPolicy: Parameters<typeof matchMarketEvent>[2]
  alerts: IntelligenceWorkspaceAlertRecord[]
}

export function toTimelineRow(
  item: IntelligenceItem,
  cluster: IntelligenceEventCluster | undefined,
  revisions: IntelligenceItemRevision[],
  matchContext: WorkspaceMatchContext,
  pipeline: IntelligencePipeline,
  sourceCatalog: IntelligenceWorkspaceSourceCatalog
): IntelligenceTimelineRow {
  const event = itemToMarketEvent(item)
  const match = matchMarketEvent(event, matchContext.monitoringScope, matchContext.matchPolicy)
  const alert = findAlert(matchContext.alerts, item.itemId, cluster?.clusterId)
  const definition = sourceCatalog.get(item.sourceId)
  const labels = parseProcessingLabels(item.processingLabelsJson)
  const itemImpacts = pipeline.listImpacts().filter((impact) => impact.itemId === item.itemId)
  const primaryImpact = pickPrimaryImpact(itemImpacts)
  const displayTitle = sanitizeIntelligenceText(cluster?.title ?? item.title)
  const publishedAt = resolveEffectivePublishedAt({
    publishedAt: item.publishedAt,
    detectedAt: item.detectedAt,
    title: displayTitle
  })
  const timelineAt = publishedAt ?? item.detectedAt
  const displayAt = timelineAt
  const isBackfill =
    labels.isBackfill ??
    (publishedAt && item.detectedAt ? isBackfillItem(publishedAt, item.detectedAt) : false)

  return {
    rowId: cluster?.clusterId ?? item.itemId,
    identityKind: cluster ? 'cluster' : 'item',
    clusterId: cluster?.clusterId,
    itemId: item.itemId,
    sourceId: item.sourceId,
    sourceName: definition?.displayName ?? item.sourceId,
    sourceGroup: definition?.sourceGroup ?? 'unknown',
    eventType: item.eventType,
    title: displayTitle,
    summary: item.summary ? sanitizeIntelligenceText(item.summary) : undefined,
    publishedAt,
    detectedAt: item.detectedAt,
    displayAt,
    timelineAt,
    isBackfill,
    assessmentStatus: labels.assessmentStatus ?? (item.timelineStatus === 'evaluated' ? 'evaluated' : 'pending'),
    assessmentErrorCode: labels.assessmentErrorCode,
    symbols: parseJsonArray(item.symbolsJson),
    alertStatus: alert?.status ?? 'none',
    hasRevision: revisions.some((revision) => revision.itemId === item.itemId && revision.revisionKind !== 'initial'),
    clusterStatus: cluster?.status,
    relevance: match.relevance,
    match,
    intelligenceLayer: labels.intelligenceLayer ?? definition?.intelligenceLayer,
    dataDomain: labels.dataDomain ?? definition?.dataDomain,
    eventFamily: labels.eventFamily ?? definition?.eventFamily,
    direction: primaryImpact?.direction,
    magnitude: primaryImpact?.magnitude,
    confidence: primaryImpact?.confidence,
    impactReason: primaryImpact?.reasoning,
    impactScope: primaryImpact ? `${primaryImpact.scopeType}:${primaryImpact.scopeKey}` : undefined,
    sourceReliability: definition?.reliabilityTier
  }
}

export function passesFilters(
  row: IntelligenceTimelineRow,
  filters: IntelligenceWorkspaceFilters,
  matchContext: WorkspaceMatchContext
): boolean {
  if (filters.sourceGroup && filters.sourceGroup !== 'all' && row.sourceGroup !== filters.sourceGroup) return false
  if (filters.symbol && !row.symbols.some((symbol) => symbol.includes(filters.symbol!.toUpperCase()))) return false
  if (filters.eventType && filters.eventType !== 'all' && row.eventType !== filters.eventType) return false
  if (filters.status && filters.status !== 'all' && row.clusterStatus !== filters.status) return false
  if (filters.alertDecision && filters.alertDecision !== 'all' && row.alertStatus !== filters.alertDecision) return false
  if (!filters.includeBackfill && row.isBackfill) return false
  if (filters.layer && filters.layer !== 'all' && row.intelligenceLayer !== filters.layer) return false
  if (filters.direction && filters.direction !== 'all' && row.direction !== filters.direction) return false
  if (filters.eventFamily && filters.eventFamily !== 'all' && row.eventFamily !== filters.eventFamily) return false
  if (
    filters.sourceReliability &&
    filters.sourceReliability !== 'all' &&
    row.sourceReliability !== filters.sourceReliability
  ) {
    return false
  }
  const timelineAt = row.timelineAt ?? row.displayAt ?? row.publishedAt ?? row.detectedAt
  if (!timelineAt || !withinTimeRange(timelineAt, filters.timeRange)) return false

  const scope = filters.scope ?? 'both'
  if (scope !== 'all' && !isTimelineRelevant(row.match, scope)) return false

  return true
}

export type IntelligenceWorkspaceQueries = ReturnType<typeof createIntelligenceWorkspaceQueries>
