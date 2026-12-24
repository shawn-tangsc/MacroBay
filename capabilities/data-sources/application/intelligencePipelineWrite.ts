import type { NormalizedIntelligenceItemDraft, ParsedIntelligenceRecord } from '../adapters/sourceAdapter'
import type {
  IntelligencePipelineJudgementPort,
  PipelineAssessment,
  PipelineClusterResolverIndex,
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

/** 一批归一化共用的写索引：避免每条 draft 对 items / revisions / metricEvents 做全量扫描。 */
export type NormalizeWriteIndex = {
  itemIdByCanonicalDedupeKey: Map<string, string>
  revisionsByItemId: Map<string, IntelligenceItemRevision[]>
  metricEventsById: Map<string, PipelineMetricEvent>
}

export function createNormalizeWriteIndex(state: Pick<IntelligencePipelineState, 'items' | 'revisions' | 'metricEvents'>): NormalizeWriteIndex {
  const itemIdByCanonicalDedupeKey = new Map<string, string>()
  for (const item of state.items.values()) {
    const key = item.canonicalDedupeKey
    if (!itemIdByCanonicalDedupeKey.has(key)) {
      itemIdByCanonicalDedupeKey.set(key, item.itemId)
    }
  }
  const revisionsByItemId = new Map<string, IntelligenceItemRevision[]>()
  for (const revision of state.revisions) {
    const itemId = revision.itemId
    const list = revisionsByItemId.get(itemId)
    if (list === undefined) revisionsByItemId.set(itemId, [revision])
    else list.push(revision)
  }
  const metricEventsById = new Map<string, PipelineMetricEvent>()
  for (const event of state.metricEvents) metricEventsById.set(event.metricEventId, event)
  return { itemIdByCanonicalDedupeKey, revisionsByItemId, metricEventsById }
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
  writeIndex: NormalizeWriteIndex
  clusterResolver: PipelineClusterResolverIndex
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

  const existingItemId = input.writeIndex.itemIdByCanonicalDedupeKey.get(normalizedDraft.canonicalDedupeKey)
  const existingItem = existingItemId === undefined ? undefined : input.items.get(existingItemId)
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
    existingRevisions: input.revisions,
    existingRevisionsByItemId: input.writeIndex.revisionsByItemId
  })

  if (revisionResult.created && revisionResult.revision) {
    input.revisions.push(revisionResult.revision)
    const list = input.writeIndex.revisionsByItemId.get(itemId)
    if (list === undefined) input.writeIndex.revisionsByItemId.set(itemId, [revisionResult.revision])
    else list.push(revisionResult.revision)
  }
  if (revisionResult.isDuplicate && existingItem) {
    return false
  }

  const metricEvent = persistMetricEventFromDraft({
    itemId,
    sourceId: input.rawRecord.sourceId,
    draftJson: normalizedDraft.metricEventJson,
    metricEvents: input.metricEvents,
    metricEventsById: input.writeIndex.metricEventsById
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
  const itemEntities = existingItem
    ? parseEntitiesJson(existingItem.entitiesJson)
    : normalizedDraft.entities
      ? [...normalizedDraft.entities]
      : input.classification.entities
        ? [...input.classification.entities]
        : []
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
  input.writeIndex.itemIdByCanonicalDedupeKey.set(normalizedDraft.canonicalDedupeKey, itemId)
  if (!existingItem) {
    input.newItemIds.push(itemId)
  }

  const clusterResult = input.clusterResolver.resolve({
    sourceId: input.rawRecord.sourceId,
    sourceGroup: input.config.sourceGroup,
    clusterType: normalizedDraft.clusterType,
    clusterKey: normalizedDraft.clusterKey,
    title: normalizedDraft.title,
    publishedAt: normalizedDraft.publishedAt,
    detectedAt: normalizedDraft.detectedAt,
    entities: normalizedDraft.entities ?? [],
    itemEntities,
    itemId,
    trustLevel: input.config.trustLevel
  })
  input.clusters.set(clusterResult.cluster.clusterId, {
    ...clusterResult.cluster,
    primaryItemId: itemId
  })
  input.items.set(itemId, { ...input.items.get(itemId)!, clusterId: clusterResult.cluster.clusterId })
  return true
}

function parseEntitiesJson(value: string | undefined): string[] {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed.map(String) : []
  } catch {
    return []
  }
}

export function persistMetricEventFromDraft(input: {
  itemId: string
  sourceId: string
  draftJson?: string
  metricEvents: PipelineMetricEvent[]
  metricEventsById?: Map<string, PipelineMetricEvent>
}): PipelineMetricEvent | undefined {
  if (!input.draftJson?.trim()) return undefined
  try {
    const draft = JSON.parse(input.draftJson) as MetricIntelligenceEventDraft
    const metricEventId = `metric-${input.itemId}-${draft.metricKey}`
    const existing = input.metricEventsById !== undefined
      ? input.metricEventsById.get(metricEventId)
      : input.metricEvents.find((entry) => entry.metricEventId === metricEventId)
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
    input.metricEventsById?.set(metricEventId, event)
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

export type PipelineRawRecordPurgeResult = Readonly<{
  removedItemIds: readonly string[]
  removedRevisions: number
  removedAssessments: number
  removedImpacts: number
  removedSignals: number
}>

/**
 * 按 primaryRawRecordId 精确清派生（r55 博主帖价值门槛 drop 清理，2026-12-25）：
 * 只删命中 raw 产生的 items 及其 revisions/assessments/impacts/sentimentSignals；
 * 其它来源与未命中项不动。数组原地修改（pipeline 持有同一份数组引用），持久化失败回滚内存；幂等。
 */
export async function purgeDerivedForRawRecordsState(
  state: Pick<IntelligencePipelineState, 'items' | 'revisions' | 'assessments' | 'impacts' | 'sentimentSignals'>,
  rawRecordIds: readonly string[],
  persist?: () => Promise<void>
): Promise<PipelineRawRecordPurgeResult> {
  const rawIds = new Set(rawRecordIds)
  const previousItems = [...state.items.values()]
  const removedItems = [...state.items.values()].filter((item) => rawIds.has(item.primaryRawRecordId))
  const removedItemIds = removedItems.map((item) => item.itemId)
  const itemIds = new Set(removedItemIds)
  const previousRevisions = [...state.revisions]
  const previousAssessments = [...state.assessments]
  const previousImpacts = [...state.impacts]
  const previousSignals = [...state.sentimentSignals]
  for (const item of removedItems) state.items.delete(item.itemId)
  const keep = <T extends { itemId: string }>(rows: readonly T[]): T[] => rows.filter((row) => !itemIds.has(row.itemId))
  const nextRevisions = keep(state.revisions)
  const nextAssessments = keep(state.assessments)
  const nextImpacts = keep(state.impacts)
  const nextSignals = keep(state.sentimentSignals)
  state.revisions.splice(0, state.revisions.length, ...nextRevisions)
  state.assessments.splice(0, state.assessments.length, ...nextAssessments)
  state.impacts.splice(0, state.impacts.length, ...nextImpacts)
  state.sentimentSignals.splice(0, state.sentimentSignals.length, ...nextSignals)
  const result: PipelineRawRecordPurgeResult = {
    removedItemIds: Object.freeze(removedItemIds),
    removedRevisions: previousRevisions.length - nextRevisions.length,
    removedAssessments: previousAssessments.length - nextAssessments.length,
    removedImpacts: previousImpacts.length - nextImpacts.length,
    removedSignals: previousSignals.length - nextSignals.length
  }
  const changed = result.removedItemIds.length > 0 || result.removedRevisions > 0
    || result.removedAssessments > 0 || result.removedImpacts > 0 || result.removedSignals > 0
  if (changed && persist !== undefined) {
    try {
      await persist()
    } catch (error) {
      state.items.clear()
      for (const item of previousItems) state.items.set(item.itemId, item)
      state.revisions.splice(0, state.revisions.length, ...previousRevisions)
      state.assessments.splice(0, state.assessments.length, ...previousAssessments)
      state.impacts.splice(0, state.impacts.length, ...previousImpacts)
      state.sentimentSignals.splice(0, state.sentimentSignals.length, ...previousSignals)
      throw error
    }
  }
  return result
}
