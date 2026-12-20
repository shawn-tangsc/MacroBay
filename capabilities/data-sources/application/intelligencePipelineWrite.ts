import type { NormalizedIntelligenceItemDraft, ParsedIntelligenceRecord } from '../adapters/sourceAdapter'
import type {
  IntelligencePipelineJudgementPort,
  PipelineAssessment,
  PipelineEventCluster,
  PipelineItem,
  PipelineMetricEvent,
  PipelineSentimentAggregate,
  PipelineSentimentSignal,
  PipelineSnapshot,
  PipelineSourceClassification
} from '../contracts/intelligencePipelinePorts'
import type { MetricIntelligenceEventDraft } from '../schema/intelligenceMetricEvent'
import type { IntelligenceItemRevision } from '../schema/intelligenceRecord'
import type { IntelligenceSourceConfig, IntelligenceSourceDefinition } from '../schema/intelligenceSource'
import { normalizePublishedAt } from './publishedAtNormalizer'
import { normalizeEventType } from './eventTypeNormalizer'
import { resolveRevision } from './revisionResolver'
import { isDefillamaStablecoinRetiredPath } from './sourceRetirementPolicy'

export type IntelligencePipelineState = {
  items: Map<string, PipelineItem>
  clusters: Map<string, PipelineEventCluster>
  revisions: IntelligenceItemRevision[]
  assessments: PipelineAssessment[]
  sentimentSignals: PipelineSentimentSignal[]
  sentimentAggregates: Map<string, PipelineSentimentAggregate>
  metricEvents: PipelineMetricEvent[]
  impacts: PipelineSnapshot['impacts']
}

export function processNormalizedDraft(input: {
  judgement: IntelligencePipelineJudgementPort
  draft: NormalizedIntelligenceItemDraft
  parsed: ParsedIntelligenceRecord
  rawRecord: { rawRecordId: string; sourceId: string; detectedAt: string }
  config: IntelligenceSourceConfig
  adapterParserVersion: string
  definition: IntelligenceSourceDefinition
  classification: PipelineSourceClassification
  items: Map<string, PipelineItem>
  clusters: Map<string, PipelineEventCluster>
  revisions: IntelligenceItemRevision[]
  metricEvents: PipelineMetricEvent[]
  newItemIds: string[]
  /** Older than the backfill age: kept out of the queues, so it must not say "queued". */
  isBackfill: boolean
}): boolean {
  const { judgement } = input
  const publishedAt = normalizePublishedAt(input.draft.publishedAt) ?? input.draft.publishedAt
  const eventType = normalizeEventType({
    eventType: input.draft.eventType,
    sourceCategory: input.config.category,
    clusterType: input.draft.clusterType
  })
  const normalizedDraft = {
    ...input.draft,
    publishedAt,
    eventType
  }

  const existingItem = [...input.items.values()].find(
    (item) => item.canonicalDedupeKey === normalizedDraft.canonicalDedupeKey
  )
  const itemId = existingItem?.itemId ?? `item-${normalizedDraft.canonicalDedupeKey}`

  const revisionResult = resolveRevision({
    candidate: {
      itemId,
      canonicalDedupeKey: normalizedDraft.canonicalDedupeKey,
      title: normalizedDraft.title,
      summary: normalizedDraft.summary,
      bodyHash: input.draft.bodyHash ?? input.parsed.bodyHash,
      publishedAt: normalizedDraft.publishedAt,
      detectedAt: normalizedDraft.detectedAt
    },
    existingRevisions: input.revisions
  })

  if (revisionResult.created && revisionResult.revision) {
    input.revisions.push(revisionResult.revision)
  }
  if (revisionResult.isDuplicate && existingItem) {
    return false
  }

  const metricEvent = persistMetricEventFromDraft({
    itemId,
    sourceId: input.rawRecord.sourceId,
    draftJson: normalizedDraft.metricEventJson,
    metricEvents: input.metricEvents
  })

  const processingLabels = judgement.serializeProcessingLabels(
    judgement.mergeProcessingLabels(judgement.parseProcessingLabels(existingItem?.processingLabelsJson), {
      isBackfill: input.isBackfill,
      // A backfill item never enters the assess queue, so "queued" would be a lie it can never leave.
      assessmentStatus: input.isBackfill ? 'pending' : 'queued',
      intelligenceLayer: normalizedDraft.intelligenceLayer ?? input.definition.intelligenceLayer,
      dataDomain: normalizedDraft.dataDomain ?? input.definition.dataDomain,
      eventFamily: normalizedDraft.eventFamily ?? input.definition.eventFamily,
      eventSubtype: normalizedDraft.eventSubtype ?? input.classification.eventSubtype,
      metricEventId: metricEvent?.metricEventId,
      relevanceOutcome: input.classification.outcome,
      sentimentEligible: input.classification.sentimentEligible,
      classifierCaveats: input.classification.caveats.length > 0 ? input.classification.caveats : undefined,
      impactHintJson: normalizedDraft.impactHintJson
    })
  )

  const item: PipelineItem = existingItem ?? {
    itemId,
    primaryRawRecordId: input.rawRecord.rawRecordId,
    canonicalDedupeKey: normalizedDraft.canonicalDedupeKey,
    sourceId: input.rawRecord.sourceId,
    eventType: normalizedDraft.eventType,
    title: normalizedDraft.title,
    summary: normalizedDraft.summary,
    url: normalizedDraft.url,
    sourceCategory: input.config.category,
    sourceTrust: input.config.trustLevel,
    publishedAt: normalizedDraft.publishedAt,
    detectedAt: normalizedDraft.detectedAt,
    language: input.config.language,
    entitiesJson: normalizedDraft.entities
      ? JSON.stringify(normalizedDraft.entities)
      : input.classification.entities
        ? JSON.stringify(input.classification.entities)
        : undefined,
    symbolsJson: normalizedDraft.symbols
      ? JSON.stringify(normalizedDraft.symbols)
      : input.classification.symbols
        ? JSON.stringify(input.classification.symbols)
        : undefined,
    severityHint: normalizedDraft.severityHint,
    processingLabelsJson: processingLabels,
    timelineStatus: 'new',
    normalizerVersion: input.adapterParserVersion
  }
  input.items.set(itemId, {
    ...item,
    eventType: normalizedDraft.eventType,
    title: normalizedDraft.title,
    summary: normalizedDraft.summary,
    url: normalizedDraft.url,
    publishedAt: normalizedDraft.publishedAt,
    processingLabelsJson: processingLabels,
    timelineStatus: existingItem?.timelineStatus ?? 'new'
  })
  if (!existingItem) {
    input.newItemIds.push(itemId)
  }

  const clusterResult = judgement.resolveCluster({
    candidate: {
      sourceId: input.rawRecord.sourceId,
      sourceGroup: input.config.sourceGroup,
      clusterType: normalizedDraft.clusterType,
      clusterKey: normalizedDraft.clusterKey,
      title: normalizedDraft.title,
      publishedAt: normalizedDraft.publishedAt,
      detectedAt: normalizedDraft.detectedAt,
      entities: normalizedDraft.entities ?? [],
      itemId,
      trustLevel: input.config.trustLevel
    },
    existingClusters: [...input.clusters.values()],
    existingItems: [...input.items.values()]
  })
  input.clusters.set(clusterResult.cluster.clusterId, {
    ...clusterResult.cluster,
    primaryItemId: itemId
  })
  input.items.set(itemId, { ...input.items.get(itemId)!, clusterId: clusterResult.cluster.clusterId })
  return true
}

export function persistMetricEventFromDraft(input: {
  itemId: string
  sourceId: string
  draftJson?: string
  metricEvents: PipelineMetricEvent[]
}): PipelineMetricEvent | undefined {
  if (!input.draftJson?.trim()) return undefined
  try {
    const draft = JSON.parse(input.draftJson) as MetricIntelligenceEventDraft
    const metricEventId = `metric-${input.itemId}-${draft.metricKey}`
    const existing = input.metricEvents.find((entry) => entry.metricEventId === metricEventId)
    if (existing) {
      // Same day, new value: the source revised `period`. Take it only when the incoming release
      // is not older than what we already hold — a late-arriving older payload must not undo a
      // newer revision (PRD AC-18: one point per day, the latest release wins).
      const incoming = Date.parse(draft.releaseTime)
      const held = Date.parse(existing.releaseTime)
      const notOlder = Number.isFinite(incoming) && (!Number.isFinite(held) || incoming >= held)
      if (notOlder && existing.actual !== draft.actual) {
        existing.actual = draft.actual
        existing.releaseTime = draft.releaseTime
        existing.rawValueJson = draft.rawValueJson
        existing.surpriseDirection = draft.surpriseDirection
      }
      return existing
    }

    const event: PipelineMetricEvent = {
      metricEventId,
      itemId: input.itemId,
      metricVersion: 'v1',
      ...draft,
      sourceId: draft.sourceId ?? input.sourceId
    }
    input.metricEvents.push(event)
    return event
  } catch {
    return undefined
  }
}

export function splitRetiredPipelineOutput(snapshot: PipelineSnapshot): {
  active: PipelineSnapshot
  legacy: PipelineSnapshot
} {
  const assessments = snapshot.assessments
  const sentimentSignals = snapshot.sentimentSignals
  const sentimentAggregates = snapshot.sentimentAggregates
  const impacts = snapshot.impacts
  const retiredItemIds = new Set(
    snapshot.items
      .filter((item) => isDefillamaStablecoinRetiredPath(item.sourceId))
      .map((item) => item.itemId)
  )
  const retiredImpactIds = new Set(
    impacts
      .filter((impact) => retiredItemIds.has(impact.itemId))
      .map((impact) => impact.impactId)
  )
  const isLegacyItemId = (itemId: string) => retiredItemIds.has(itemId)
  const isLegacyAggregate = (aggregate: PipelineSentimentAggregate) =>
    hasRetiredSupport(aggregate.supportingItemIdsJson, retiredItemIds) ||
    hasRetiredSupport(aggregate.supportingImpactIdsJson, retiredImpactIds)

  return {
    active: {
      items: snapshot.items.filter((item) => !isLegacyItemId(item.itemId)),
      clusters: snapshot.clusters.filter((cluster) => !isDefillamaStablecoinRetiredPath(cluster.primarySourceId)),
      revisions: snapshot.revisions.filter((revision) => !isLegacyItemId(revision.itemId)),
      assessments: assessments.filter((assessment) => !isLegacyItemId(assessment.itemId)),
      sentimentSignals: sentimentSignals.filter((signal) => !isLegacyItemId(signal.itemId)),
      sentimentAggregates: sentimentAggregates.filter((aggregate) => !isLegacyAggregate(aggregate)),
      metricEvents: snapshot.metricEvents.filter((metric) => !isLegacyItemId(metric.itemId)),
      impacts: impacts.filter((impact) => !isLegacyItemId(impact.itemId)),
      updatedAt: snapshot.updatedAt
    },
    legacy: {
      items: snapshot.items.filter((item) => isLegacyItemId(item.itemId)),
      clusters: snapshot.clusters.filter((cluster) => isDefillamaStablecoinRetiredPath(cluster.primarySourceId)),
      revisions: snapshot.revisions.filter((revision) => isLegacyItemId(revision.itemId)),
      assessments: assessments.filter((assessment) => isLegacyItemId(assessment.itemId)),
      sentimentSignals: sentimentSignals.filter((signal) => isLegacyItemId(signal.itemId)),
      sentimentAggregates: sentimentAggregates.filter((aggregate) => isLegacyAggregate(aggregate)),
      metricEvents: snapshot.metricEvents.filter((metric) => isLegacyItemId(metric.itemId)),
      impacts: impacts.filter((impact) => isLegacyItemId(impact.itemId)),
      updatedAt: snapshot.updatedAt
    }
  }
}

function hasRetiredSupport(value: string | undefined, retiredIds: ReadonlySet<string>): boolean {
  if (!value || retiredIds.size === 0) return false
  try {
    const parsed = JSON.parse(value) as unknown
    return Array.isArray(parsed) && parsed.some((entry) => typeof entry === 'string' && retiredIds.has(entry))
  } catch {
    return false
  }
}
