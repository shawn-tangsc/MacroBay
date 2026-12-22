import type {
  IntelligencePipelineJudgementPort,
  PipelineImpact,
  PipelineItem,
  PipelineSentimentAggregate,
  PipelineSentimentHorizon,
  PipelineSentimentScope,
  PipelineSentimentSignal
} from '../contracts/intelligencePipelinePorts'
import type { IntelligencePipelineState } from './intelligencePipelineWrite'

export type AssessmentOutcome = {
  assessmentCount: number
  failedCount: number
  publishedImpacts: Array<{ impact: PipelineImpact; item: PipelineItem }>
}

export type SentimentAggregateChange = {
  aggregate: PipelineSentimentAggregate
  previous?: PipelineSentimentAggregate
}

export function assessChangedItemsState(input: {
  state: IntelligencePipelineState
  judgement: IntelligencePipelineJudgementPort
  itemIds?: string[]
  definitionOf: (sourceId: string) => import('../schema/intelligenceSource').IntelligenceSourceDefinition | undefined
}): AssessmentOutcome {
  const { state, judgement } = input
  const targetItems = input.itemIds?.length
    ? input.itemIds.map((itemId) => state.items.get(itemId)).filter(Boolean)
    : [...state.items.values()].filter((item) => {
        const labels = judgement.parseProcessingLabels(item.processingLabelsJson)
        return labels.assessmentStatus !== 'evaluated' || item.timelineStatus === 'new'
      })

  let assessmentCount = 0
  let failedCount = 0
  const publishedImpacts: Array<{ impact: PipelineImpact; item: PipelineItem }> = []
  for (const item of targetItems) {
    if (!item) continue

    const effectiveRevision = [...state.revisions]
      .filter((revision) => revision.itemId === item.itemId)
      .sort((left, right) => right.detectedAt.localeCompare(left.detectedAt))[0]
    const alreadyAssessed = state.assessments.some(
      (assessment) =>
        assessment.itemId === item.itemId &&
        assessment.effectiveRevisionId === effectiveRevision?.revisionId &&
        assessment.engineVersion === 'macro-sector-asset-v1'
    )
    if (alreadyAssessed && item.timelineStatus === 'evaluated') {
      continue
    }

    state.items.set(item.itemId, {
      ...item,
      processingLabelsJson: judgement.serializeProcessingLabels(
        judgement.mergeProcessingLabels(judgement.parseProcessingLabels(item.processingLabelsJson), {
          assessmentStatus: 'evaluating'
        })
      )
    })

    try {
      const definition = input.definitionOf(item.sourceId)
      if (!definition) {
        throw new Error(`Unknown source definition for ${item.sourceId}`)
      }

      const labels = judgement.parseProcessingLabels(item.processingLabelsJson)
      const metricEvent = labels.metricEventId
        ? state.metricEvents.find((entry) => entry.metricEventId === labels.metricEventId)
        : state.metricEvents.find((entry) => entry.itemId === item.itemId)

      const ruleResults = judgement.evaluateImpact({
        item,
        metricEvent,
        sourceDefinition: definition
      })

      const createdImpacts: PipelineImpact[] = ruleResults.map((result, index) => ({
        impactId: `impact-${item.itemId}-${state.impacts.length + index + 1}`,
        itemId: item.itemId,
        clusterId: item.clusterId,
        metricEventId: metricEvent?.metricEventId,
        createdAt: new Date().toISOString(),
        ...result
      }))

      for (const impact of createdImpacts) {
        const existingIndex = state.impacts.findIndex((entry) => entry.impactId === impact.impactId)
        if (existingIndex >= 0) state.impacts[existingIndex] = impact
        else state.impacts.push(impact)
        publishedImpacts.push({ impact, item })
      }

      const assessment =
        createdImpacts.length > 0
          ? judgement.buildAssessmentFromImpacts({
              itemId: item.itemId,
              clusterId: item.clusterId,
              effectiveRevisionId: effectiveRevision?.revisionId,
              impacts: createdImpacts,
              assessmentCount: state.assessments.length
            })
          : judgement.buildNeutralAssessment({
              itemId: item.itemId,
              clusterId: item.clusterId,
              effectiveRevisionId: effectiveRevision?.revisionId,
              assessmentCount: state.assessments.length
            })

      state.assessments.push(assessment)
      state.items.set(item.itemId, {
        ...item,
        timelineStatus: 'evaluated',
        processingLabelsJson: judgement.serializeProcessingLabels(
          judgement.mergeProcessingLabels(judgement.parseProcessingLabels(item.processingLabelsJson), {
            assessmentStatus: 'evaluated',
            assessmentErrorCode: undefined
          })
        )
      })
      assessmentCount += 1
    } catch (error) {
      failedCount += 1
      state.items.set(item.itemId, {
        ...item,
        timelineStatus: 'new',
        processingLabelsJson: judgement.serializeProcessingLabels(
          judgement.mergeProcessingLabels(judgement.parseProcessingLabels(item.processingLabelsJson), {
            assessmentStatus: 'failed',
            assessmentErrorCode: error instanceof Error ? error.message : 'impact-evaluation-failed'
          })
        )
      })
    }
  }

  return { assessmentCount, failedCount, publishedImpacts }
}

export function retryItemAssessmentState(input: {
  state: IntelligencePipelineState
  judgement: IntelligencePipelineJudgementPort
  itemId: string
  definitionOf: (sourceId: string) => import('../schema/intelligenceSource').IntelligenceSourceDefinition | undefined
}): AssessmentOutcome | undefined {
  const { state, judgement, itemId } = input
  const item = state.items.get(itemId)
  if (!item) return undefined

  for (let index = state.assessments.length - 1; index >= 0; index -= 1) {
    if (state.assessments[index]?.itemId === itemId) {
      state.assessments.splice(index, 1)
    }
  }
  for (let index = state.impacts.length - 1; index >= 0; index -= 1) {
    if (state.impacts[index]?.itemId === itemId) {
      state.impacts.splice(index, 1)
    }
  }

  state.items.set(itemId, {
    ...item,
    timelineStatus: 'new',
    processingLabelsJson: judgement.serializeProcessingLabels(
      judgement.mergeProcessingLabels(judgement.parseProcessingLabels(item.processingLabelsJson), {
        assessmentStatus: 'queued',
        assessmentErrorCode: undefined
      })
    )
  })

  return assessChangedItemsState({ state, judgement, itemIds: [itemId], definitionOf: input.definitionOf })
}

export function refreshSentimentAggregatesState(input: {
  state: IntelligencePipelineState
  judgement: IntelligencePipelineJudgementPort
  scopeKey?: string
  horizon?: PipelineSentimentHorizon
  itemIds?: string[]
}): { aggregateCount: number; changedAggregates: SentimentAggregateChange[] } {
  const { state, judgement } = input
  const horizon = input.horizon ?? '1h'
  const targetItemIds = input.itemIds?.length ? new Set(input.itemIds) : undefined
  const newSignals: PipelineSentimentSignal[] = []

  for (const assessment of state.assessments) {
    if (targetItemIds && !targetItemIds.has(assessment.itemId)) continue
    const item = state.items.get(assessment.itemId)
    if (!item) continue

    const labels = judgement.parseProcessingLabels(item.processingLabelsJson)
    if (labels.sentimentEligible === false) continue

    const itemImpacts = state.impacts.filter((impact) => impact.itemId === assessment.itemId)
    if (itemImpacts.length > 0) {
      for (const impact of itemImpacts) {
        const impactHorizon = judgement.mapImpactHorizonToSentimentHorizon(impact.horizon)
        if (input.scopeKey && impact.scopeKey !== input.scopeKey && input.scopeKey !== 'global') continue
        if (
          state.sentimentSignals.some(
            (signal) => signal.impactId === impact.impactId && signal.horizon === impactHorizon
          )
        ) {
          continue
        }
        newSignals.push(judgement.buildSentimentSignalFromImpact(impact, item, assessment, impactHorizon))
      }
      continue
    }

    const fallbackScopeType = 'market-wide'
    const fallbackScopeKey = input.scopeKey ?? 'global'
    if (
      state.sentimentSignals.some(
        (signal) =>
          signal.assessmentId === assessment.assessmentId &&
          signal.scopeKey === fallbackScopeKey &&
          signal.horizon === horizon
      )
    ) {
      continue
    }
    newSignals.push(
      judgement.buildSentimentSignalFromAssessment(assessment, item, fallbackScopeType, fallbackScopeKey, horizon)
    )
  }

  if (newSignals.length > 0) {
    state.sentimentSignals.push(...newSignals)
  }

  const scopeTargets = collectAggregateScopes(judgement, state.sentimentSignals, input.scopeKey)
  const changedAggregates: SentimentAggregateChange[] = []
  for (const target of scopeTargets) {
    for (const targetHorizon of collectAggregateHorizons(state.sentimentSignals, horizon)) {
      const aggregateSignals = state.sentimentSignals.filter(
        (signal) =>
          signal.scopeType === target.scopeType &&
          signal.scopeKey === target.scopeKey &&
          signal.horizon === targetHorizon
      )
      const aggregate = judgement.aggregateSentimentSignals({
        scopeType: target.scopeType,
        scopeKey: target.scopeKey,
        horizon: targetHorizon,
        signals: aggregateSignals
      })
      const previous = state.sentimentAggregates.get(aggregate.aggregateId)
      if (aggregate.signalCount > 0) {
        state.sentimentAggregates.set(aggregate.aggregateId, aggregate)
        if (
          !previous ||
          previous.updatedAt !== aggregate.updatedAt ||
          previous.aggregateScore !== aggregate.aggregateScore ||
          previous.aggregateLabel !== aggregate.aggregateLabel
        ) {
          changedAggregates.push({ aggregate, previous })
        }
      } else if (previous) {
        state.sentimentAggregates.delete(aggregate.aggregateId)
      }
    }
  }

  return { aggregateCount: state.sentimentAggregates.size, changedAggregates }
}

function collectAggregateScopes(
  judgement: IntelligencePipelineJudgementPort,
  signals: PipelineSentimentSignal[],
  preferredScopeKey?: string
): Array<{ scopeType: PipelineSentimentScope; scopeKey: string }> {
  const scopes = new Map<string, { scopeType: PipelineSentimentScope; scopeKey: string }>()
  for (const scope of judgement.defaultAggregateScopes) {
    scopes.set(`${scope.scopeType}:${scope.scopeKey}`, scope)
  }
  for (const signal of signals) {
    scopes.set(`${signal.scopeType}:${signal.scopeKey}`, {
      scopeType: signal.scopeType,
      scopeKey: signal.scopeKey
    })
  }
  if (preferredScopeKey) {
    return [...scopes.values()].filter((scope) => scope.scopeKey === preferredScopeKey || preferredScopeKey === 'global')
  }
  return [...scopes.values()]
}

function collectAggregateHorizons(
  signals: PipelineSentimentSignal[],
  preferredHorizon: PipelineSentimentHorizon
): PipelineSentimentHorizon[] {
  const horizons = new Set<PipelineSentimentHorizon>([preferredHorizon])
  for (const signal of signals) horizons.add(signal.horizon)
  return [...horizons]
}
