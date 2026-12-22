import { invalidationText } from '../contracts/analysisOutput'
import type {
  AnalysisConclusion,
  AnalysisScenarioHorizon,
  AnalysisSummary,
  Catalyst,
  DirectionAdvice,
  EvidenceClaim,
  FactClaim,
  Hypothesis,
  Prediction,
  ReactionClaim,
  Scenario,
  TimelineEntry
} from '../contracts/analysisOutput'
import type { AnalysisRun } from '../contracts/analysisRun'

/** 校验后的模型输出里，拼装记录需要的公共段落。 */
export type AnalysisRecordOutput<TAsset extends string = string, TConclusionExtra extends object = {}> = Readonly<{
  conclusion: AnalysisConclusion<TConclusionExtra>
  knownFacts: readonly FactClaim[]
  transmissionHypotheses: readonly Hypothesis[]
  marketReaction: readonly ReactionClaim[]
  supportingEvidence: readonly EvidenceClaim[]
  counterEvidence: readonly EvidenceClaim[]
  scenarios: readonly Scenario<TAsset>[]
  directions: readonly DirectionAdvice[]
  nextCatalysts: readonly Catalyst[]
  dataCaveats: readonly string[]
  evidenceRefs: readonly string[]
}>

export type AnalysisRecordBuilderPolicy = Readonly<{
  summaryIdPrefix: string
  predictionIdPrefix: string
  timelineIdPrefix: string
  summarySchemaVersion: 1 | 2 | 3
  predictionSchemaVersion: 1
  timelineSchemaVersion: 1
  defaultTimelineTitle: string
  horizonMs: Readonly<Record<AnalysisScenarioHorizon, number>>
}>

export function makeAnalysisRecordId(prefix: string, value: string): string {
  return value.startsWith(prefix) ? value : `${prefix}${value}`
}

export function buildAnalysisSummary<
  TKind extends string,
  TAsset extends string,
  TConclusionExtra extends object,
  TOutput extends AnalysisRecordOutput<TAsset, TConclusionExtra>
>(
  run: AnalysisRun<TKind>,
  output: TOutput,
  version: number,
  createdAt: string,
  idFactory: () => string,
  policy: AnalysisRecordBuilderPolicy,
  proseLanguage?: 'zh-CN' | 'en-US'
): AnalysisSummary<TKind, TOutput, TAsset, TConclusionExtra> {
  return {
    id: makeAnalysisRecordId(policy.summaryIdPrefix, idFactory()),
    schemaVersion: policy.summarySchemaVersion,
    analysisKind: run.analysisKind,
    analysisRunId: run.id,
    eventGroupId: run.eventGroupId,
    version,
    proseLanguage: proseLanguage ?? 'zh-CN',
    // 失效条件随结论 payload 一起落（S5 §9.2）：与 `buildPredictionRecords` 同一套派生，
    // 预测表退役后 `get_latest_conclusion` 仍拿得到「什么情况下作废」。
    invalidation: output.scenarios.map((scenario) => ({
      asset: scenario.asset,
      horizonEnd: new Date(Date.parse(createdAt) + policy.horizonMs[scenario.horizon]).toISOString(),
      text: invalidationText(scenario.invalidation)
    })),
    ...output,
    createdAt
  }
}

export function buildPredictionRecords<TAsset extends string>(
  summary: Pick<AnalysisSummary, 'id'>,
  output: AnalysisRecordOutput<TAsset>,
  createdAt: string,
  idFactory: () => string,
  policy: AnalysisRecordBuilderPolicy
): Prediction<TAsset>[] {
  return output.scenarios.map((scenario) => {
    const horizonMs = policy.horizonMs[scenario.horizon]
    const horizonEnd = new Date(Date.parse(createdAt) + horizonMs).toISOString()
    return {
      id: makeAnalysisRecordId(policy.predictionIdPrefix, idFactory()),
      schemaVersion: policy.predictionSchemaVersion,
      summaryId: summary.id,
      asset: scenario.asset,
      horizonStart: createdAt,
      horizonEnd,
      baseCase: scenario.baseCase,
      conditions: scenario.conditions,
      nextCatalyst: output.nextCatalysts[0]?.statement ?? null,
      status: 'pending',
      verificationDueAt: horizonEnd,
      createdAt,
      invalidation: typeof scenario.invalidation === 'string' ? scenario.invalidation : scenario.invalidation.statement
    }
  })
}

export function buildPublishedTimeline(
  run: AnalysisRun,
  summary: AnalysisSummary,
  idFactory: () => string,
  policy: AnalysisRecordBuilderPolicy,
  safeTitle: string = policy.defaultTimelineTitle
): TimelineEntry {
  return {
    id: makeAnalysisRecordId(policy.timelineIdPrefix, idFactory()),
    schemaVersion: policy.timelineSchemaVersion,
    eventGroupId: run.eventGroupId,
    analysisRunId: run.id,
    kind: run.analysisPhase === 'review' ? 'review' : 'analysis',
    status: 'published',
    occurredAt: summary.createdAt,
    summaryRef: summary.id,
    safeTitle,
    safeExcerpt: summary.conclusion?.summary ?? summary.eventAssessment ?? null,
    direction: summary.conclusion?.direction ?? null,
    version: summary.version
  }
}
