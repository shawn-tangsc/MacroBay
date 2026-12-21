import { randomUUID } from 'node:crypto'

import type { IntelligencePipeline, IntelligenceSourceDefinition } from '@capabilities/data-sources'
import { listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import {
  buildSourceCoverageAsOf,
  isVisibleAsOf,
  normalizeMaxItems,
  summarizeSourceCoverage,
  VISIBLE_AT,
  type SourceCoveragePolicy
} from '@capabilities/shared-contracts'
import {
  MARKET_INTELLIGENCE_QUERY_CAVEATS,
  MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
  MARKET_INTELLIGENCE_QUERY_TYPES,
  type AgentSafeEvidenceRef,
  type EvidenceExcerptQueryInput,
  type EvidenceExcerptResult,
  type ImpactTimelineData,
  type MarketIntelligenceQueryCaveat,
  type MarketIntelligenceQueryResult,
  type MarketIntelligenceQueryScope,
  type MarketIntelligenceQueryType,
  type MarketIntelligenceTimeBoundQueryInput,
  type RelatedEventsData,
  type SentimentSeriesData,
  type SentimentSnapshotData,
  type SourceHealthData
} from '../browser'
import { normalizeTimeWindow } from './asOfVisibility'
import { buildSentimentSeriesData, buildSentimentSnapshotData, buildImpactTimelineData, buildRelatedEventsData } from './publicQueryDataBuilders'
import { normalizeQueryScope } from './queryScopeResolver'
import { buildQueryResultHash } from './resultHash'
import { buildEvidenceExcerpt } from './evidenceSnapshotBuilder'

/**
 * intelligence 域读口（2026-12-21 从产品 `publicQueryService` 迁入，§4.1.19 ①）。
 *
 * 这里只放「数据 owner 是 intelligence」的六条查询：新闻情绪快照/序列、相关事件、影响时间线、
 * 来源健康、证据摘录。装配由调用方注入流水线、源目录与来源覆盖策略（策略仍是
 * `SourceCoveragePolicy` 的注入口，不把其他能力的阈值写进本包）。
 */
export type IntelligenceReadPortInput = Readonly<{
  pipeline: IntelligencePipeline
  listSourceDefinitions?: () => IntelligenceSourceDefinition[]
  sourceCoveragePolicy: SourceCoveragePolicy
}>

export type IntelligenceReadPort = Readonly<{
  querySentimentSnapshot: (input: MarketIntelligenceTimeBoundQueryInput) => Promise<MarketIntelligenceQueryResult<SentimentSnapshotData>>
  querySentimentSeries: (input: MarketIntelligenceTimeBoundQueryInput) => Promise<MarketIntelligenceQueryResult<SentimentSeriesData>>
  queryRelatedEvents: (input: MarketIntelligenceTimeBoundQueryInput) => Promise<MarketIntelligenceQueryResult<RelatedEventsData>>
  queryImpactTimeline: (input: MarketIntelligenceTimeBoundQueryInput) => Promise<MarketIntelligenceQueryResult<ImpactTimelineData>>
  getSourceHealth: (input: MarketIntelligenceTimeBoundQueryInput) => Promise<MarketIntelligenceQueryResult<SourceHealthData>>
  getEvidenceExcerpt: (input: EvidenceExcerptQueryInput) => Promise<MarketIntelligenceQueryResult<EvidenceExcerptResult>>
}>

type QueryContext = {
  items: ReturnType<IntelligencePipeline['listItems']>
  impacts: ReturnType<IntelligencePipeline['listImpacts']>
  aggregates: ReturnType<IntelligencePipeline['listSentimentAggregates']>
  scope: ReturnType<typeof normalizeQueryScope>
  filters?: MarketIntelligenceTimeBoundQueryInput['filters']
  timeWindow: ReturnType<typeof normalizeTimeWindow>
  maxItems: number
  asOf: string
  caveats: MarketIntelligenceQueryCaveat[]
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>
}

export function createIntelligenceReadPort(input: IntelligenceReadPortInput): IntelligenceReadPort {
  const listSourceDefinitions = input.listSourceDefinitions ?? listIntelligenceSourceDefinitions
  const sourceCoveragePolicy = input.sourceCoveragePolicy

  const executeQuery = async <TData>(request: {
    queryType: MarketIntelligenceQueryType
    queryInput: MarketIntelligenceTimeBoundQueryInput
    buildData: (context: QueryContext) => TData
  }): Promise<MarketIntelligenceQueryResult<TData>> => {
    const timeWindow = normalizeTimeWindow(request.queryInput)
    const maxItemsResult = normalizeMaxItems(request.queryInput.maxItems)
    const scope = normalizeQueryScope(request.queryInput.scope)
    const caveats: MarketIntelligenceQueryCaveat[] = [...timeWindow.caveats, ...scope.caveats]
    if (maxItemsResult.truncated) {
      caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.maxItemsTruncated)
    }

    const asOf = timeWindow.asOf
    const items = input.pipeline
      .listItems()
      .filter((item) => isVisibleAsOf(VISIBLE_AT.item(item), asOf))
    const impacts = input.pipeline
      .listImpacts()
      .filter((impact) => isVisibleAsOf(VISIBLE_AT.impact(impact), asOf))
    const aggregates = input.pipeline
      .listSentimentAggregates()
      .filter((aggregate) => isVisibleAsOf(VISIBLE_AT.sentimentAggregate(aggregate), asOf))

    const includedSourceIds = new Set(items.map((item) => item.sourceId))
    const sourceCoverage = buildSourceCoverageAsOf({
      definitions: listSourceDefinitions(),
      runtimeStates: input.pipeline.listRuntimeStatesAsOf(asOf),
      items,
      asOf,
      includedSourceIds
    }, sourceCoveragePolicy)

    if (sourceCoverage.every((entry) => entry.productionState !== 'fresh' && !entry.includedInResult)) {
      caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.insufficientSourceCoverage)
    }

    const data = request.buildData({
      items,
      impacts,
      aggregates,
      scope,
      filters: request.queryInput.filters,
      timeWindow,
      maxItems: maxItemsResult.value,
      asOf,
      caveats,
      sourceCoverage
    })

    const evidenceRefs = collectEvidenceRefs(data)
    const confidence = computeConfidence(sourceCoverage, caveats)

    return buildEnvelope({
      queryType: request.queryType,
      asOf,
      scope: request.queryInput.scope ?? {},
      timeWindow: {
        from: timeWindow.from,
        to: timeWindow.to,
        lookbackWindowMs: timeWindow.lookbackWindowMs
      },
      confidence,
      caveats: [...new Set(caveats)] as MarketIntelligenceQueryCaveat[],
      sourceCoverage,
      evidenceRefs,
      data
    })
  }

  return Object.freeze({
    querySentimentSnapshot: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSnapshot,
        queryInput,
        buildData: ({ aggregates, items, scope, filters, asOf, caveats }) =>
          buildSentimentSnapshotData({ aggregates, items, scope, filters, asOf, caveats })
      }),
    querySentimentSeries: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSeries,
        queryInput,
        buildData: ({ aggregates, items, scope, filters, timeWindow, maxItems, asOf, caveats }) =>
          buildSentimentSeriesData({ aggregates, items, scope, filters, timeWindow, maxItems, asOf, caveats })
      }),
    queryRelatedEvents: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.relatedEvents,
        queryInput,
        buildData: ({ items, impacts, scope, filters, timeWindow, maxItems, asOf }) =>
          buildRelatedEventsData({
            items,
            impacts,
            scope,
            filters,
            timeWindow,
            maxItems,
            asOf,
            pipeline: input.pipeline
          })
      }),
    queryImpactTimeline: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.impactTimeline,
        queryInput,
        buildData: ({ items, impacts, scope, filters, timeWindow, maxItems, asOf }) =>
          buildImpactTimelineData({
            items,
            impacts,
            scope,
            filters,
            timeWindow,
            maxItems,
            asOf,
            pipeline: input.pipeline
          })
      }),
    getSourceHealth: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sourceHealth,
        queryInput,
        buildData: ({ sourceCoverage }) => ({
          sources: sourceCoverage,
          summary: summarizeSourceCoverage(sourceCoverage)
        })
      }),
    getEvidenceExcerpt: async (queryInput) => {
      const asOf = queryInput.asOf.trim()
      const items = input.pipeline.listItems()
      const { item, rawRecord } = resolveEvidenceTarget(input.pipeline, queryInput, items, asOf)
      const excerpt = buildEvidenceExcerpt({
        item,
        rawRecord,
        asOf,
        maxExcerptChars: queryInput.maxExcerptChars
      })
      const caveats: MarketIntelligenceQueryCaveat[] = []
      if (!excerpt) {
        caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.evidenceNotVisibleAsOf)
      }
      const sourceCoverage = buildSourceCoverageAsOf({
        definitions: listSourceDefinitions(),
        runtimeStates: input.pipeline.listRuntimeStatesAsOf(asOf),
        items,
        asOf,
        includedSourceIds: item ? new Set([item.sourceId]) : undefined
      }, sourceCoveragePolicy)
      return buildEnvelope({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.evidenceExcerpt,
        asOf,
        scope: {},
        timeWindow: { to: asOf },
        confidence: excerpt ? 0.8 : 0,
        caveats,
        sourceCoverage,
        evidenceRefs: excerpt ? [excerpt.evidenceRef] : [],
        data: excerpt ?? {
          evidenceRef: {
            evidenceRefId: queryInput.itemId ?? queryInput.evidenceRefId ?? 'unknown',
            sourceId: item?.sourceId ?? 'unknown',
            schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
            detectedAt: asOf,
            visibleAt: asOf,
            rendererSafeSummary: '',
            caveats: [MARKET_INTELLIGENCE_QUERY_CAVEATS.evidenceNotVisibleAsOf]
          },
          title: item?.title ?? ''
        }
      })
    }
  })
}

type BuildEnvelopeInput<TData> = {
  queryType: MarketIntelligenceQueryType
  asOf: string
  scope: MarketIntelligenceQueryScope
  timeWindow: MarketIntelligenceQueryResult<TData>['timeWindow']
  confidence: number
  caveats: MarketIntelligenceQueryCaveat[]
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>
  evidenceRefs: AgentSafeEvidenceRef[]
  data: TData
}

function buildEnvelope<TData>(input: BuildEnvelopeInput<TData>): MarketIntelligenceQueryResult<TData> {
  const queryId = randomUUID()
  const servedAt = new Date().toISOString()
  const hashInput = {
    schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
    queryType: input.queryType,
    asOf: input.asOf,
    scope: input.scope,
    timeWindow: input.timeWindow,
    confidence: input.confidence,
    caveats: input.caveats,
    sourceCoverage: input.sourceCoverage,
    evidenceRefs: input.evidenceRefs,
    data: input.data
  }
  return {
    schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
    queryId,
    queryType: input.queryType,
    asOf: input.asOf,
    servedAt,
    resultHash: buildQueryResultHash(hashInput),
    scope: input.scope ?? {},
    timeWindow: input.timeWindow,
    confidence: input.confidence,
    caveats: input.caveats,
    sourceCoverage: input.sourceCoverage,
    evidenceRefs: input.evidenceRefs,
    data: input.data
  }
}

function collectEvidenceRefs(data: unknown): AgentSafeEvidenceRef[] {
  const refs: AgentSafeEvidenceRef[] = []
  if (!data || typeof data !== 'object') return refs

  const record = data as Record<string, unknown>
  if (Array.isArray(record.events)) {
    for (const event of record.events) {
      if (event && typeof event === 'object' && Array.isArray((event as { evidenceRefs?: unknown }).evidenceRefs)) {
        refs.push(...((event as { evidenceRefs: AgentSafeEvidenceRef[] }).evidenceRefs ?? []))
      }
    }
  }
  if (Array.isArray(record.impacts)) {
    for (const impact of record.impacts) {
      if (impact && typeof impact === 'object' && Array.isArray((impact as { evidenceRefs?: unknown }).evidenceRefs)) {
        refs.push(...((impact as { evidenceRefs: AgentSafeEvidenceRef[] }).evidenceRefs ?? []))
      }
    }
  }
  if (record.evidenceRef && typeof record.evidenceRef === 'object') {
    refs.push(record.evidenceRef as AgentSafeEvidenceRef)
  }

  const deduped = new Map<string, AgentSafeEvidenceRef>()
  for (const ref of refs) deduped.set(ref.evidenceRefId, ref)
  return [...deduped.values()]
}

function computeConfidence(
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>,
  caveats: MarketIntelligenceQueryCaveat[]
): number {
  if (caveats.includes(MARKET_INTELLIGENCE_QUERY_CAVEATS.sentimentNotComputedAsOf)) return 0
  if (caveats.includes(MARKET_INTELLIGENCE_QUERY_CAVEATS.insufficientSourceCoverage)) return 0.2
  const included = sourceCoverage.filter((entry) => entry.includedInResult)
  if (included.length === 0) return 0.3
  const average = included.reduce((sum, entry) => sum + entry.confidence, 0) / included.length
  return Number(average.toFixed(2))
}

function resolveEvidenceTarget(
  pipeline: IntelligencePipeline,
  queryInput: EvidenceExcerptQueryInput,
  items: ReturnType<IntelligencePipeline['listItems']>,
  asOf: string
): { item?: ReturnType<IntelligencePipeline['listItems']>[number]; rawRecord?: ReturnType<IntelligencePipeline['listRawRecordSummaries']>[number] } {
  if (queryInput.itemId) {
    return { item: items.find((entry) => entry.itemId === queryInput.itemId) }
  }

  if (queryInput.evidenceRefId) {
    const item = items.find((entry) => entry.itemId === queryInput.evidenceRefId)
    if (item) return { item }
    const rawRecord = pipeline
      .listRawRecordSummaries()
      .find((entry) => entry.rawRecordId === queryInput.evidenceRefId && isVisibleAsOf(VISIBLE_AT.rawRecord(entry), asOf))
    if (rawRecord) return { rawRecord }
  }

  if (queryInput.impactId) {
    const impact = pipeline
      .listImpacts()
      .find((entry) => entry.impactId === queryInput.impactId && isVisibleAsOf(VISIBLE_AT.impact(entry), asOf))
    if (impact) return { item: items.find((entry) => entry.itemId === impact.itemId) }
  }

  if (queryInput.clusterId) {
    const cluster = pipeline
      .listClusters()
      .find((entry) => entry.clusterId === queryInput.clusterId && isVisibleAsOf(entry.lastDetectedAt, asOf))
    const item =
      (cluster ? items.find((entry) => entry.itemId === cluster.primaryItemId) : undefined) ??
      items.find((entry) => entry.clusterId === queryInput.clusterId)
    if (item) return { item }
  }

  return {}
}
