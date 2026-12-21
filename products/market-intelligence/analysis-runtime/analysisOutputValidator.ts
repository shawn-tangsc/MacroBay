import {
  MARKET_ANALYSIS_ERROR_CODES,
  type DirectionAdvice,
  type FactClaim,
  type Hypothesis,
  type ReactionClaim,
  type EvidenceClaim,
  type Catalyst,
  type Scenario,
  type AgentFact,
  type AnalysisConclusion,
  type SnapshotTrigger
} from '@capabilities/briefing/browser'
import {
  marketAnalysisConclusionFields,
  marketAnalysisSectionFields,
  type ModuleSignalModuleId
} from '@capabilities/briefing/browser'
import { marketAnalysisUnsafeOutputPolicy, marketAnalysisValidationPolicy } from '@capabilities/shared-contracts'
import { isMarketReactionFact } from '@capabilities/market-watch'
import { analysisValidationRules, type AnalysisValidationRule } from '@platform/ai/analysis-run/validation/rules'
export { analysisValidationRules, type AnalysisValidationRule } from '@platform/ai/analysis-run/validation/rules'
import {
  createUnsafeOutputGuards,
  type AnalysisOutputRedaction
} from '@platform/ai/analysis-run/validation/outputRedaction'
import {
  validateAnalysisOutput,
  type AnalysisShapeDefect,
  type OutputValidatorConfig
} from '@platform/ai/analysis-run/validation/outputValidator'
import { contentCheckSlotsFromContributions } from '@platform/ai/analysis-run/validation/contentChecks'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import type { AnalysisContentNote } from '@platform/ai/analysis-run/run/contentNotes'
import type { TriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { isAnalysisDivergenceBlock, type AnalysisDivergenceStance } from '@capabilities/market-watch'
import { sessionPlanDefect } from '@capabilities/market-open'

import { analysisInternalReasonCodes } from '@capabilities/briefing/browser'
import { analysisProbabilityCitationPolicy, type AnalysisProbabilityDefect } from './analysisProbabilityCitation'

const unsafeOutputGuards = createUnsafeOutputGuards({
  ...marketAnalysisUnsafeOutputPolicy,
  redactionMarker: 'MI_ANALYSIS_REDACTION'
})

export const formatUnsafeOutputRedaction = unsafeOutputGuards.formatUnsafeOutputRedaction
export type { AnalysisOutputRedaction }
export type { AnalysisShapeDefect }
export type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from '@platform/ai/analysis-run/validation/rules'
import type { AnalysisNewsAnchor, AnalysisRuleNotApplicable } from '@platform/ai/analysis-run/validation/rules'

export type FrozenAnalysisEvidence = Readonly<{
  facts: readonly Pick<AgentFact, 'factId' | 'evidenceRefId' | 'metric' | 'domain' | 'subject' | 'comparability' | 'freshness' | 'value' | 'observedAt'>[]
  evidenceRefs: readonly Pick<EvidenceClaim, 'evidenceRefId'>[]
  changeValues?: readonly number[]
  trigger?: SnapshotTrigger
}>

/** 背离立场块的形状与判定在 `analysisDivergenceConsistency`；类型从这里照旧导出。 */
export type { AnalysisDivergenceStance }

export type ValidatedAnalysisModelOutput = Readonly<{
  conclusion: AnalysisConclusion
  knownFacts: readonly FactClaim[]
  transmissionHypotheses: readonly Hypothesis[]
  marketReaction: readonly ReactionClaim[]
  supportingEvidence: readonly EvidenceClaim[]
  counterEvidence: readonly EvidenceClaim[]
  scenarios: readonly Scenario[]
  directions: readonly DirectionAdvice[]
  nextCatalysts: readonly Catalyst[]
  dataCaveats: readonly string[]
  evidenceRefs: readonly string[]
  divergences?: readonly AnalysisDivergenceStance[]
  sessionPlan?: Readonly<{ avoid: string; suggested: string }>
}>

export type AnalysisValidationTrigger = Readonly<{
  moduleId?: ModuleSignalModuleId | null
  triggerKey: string
  newsAnchor?: AnalysisNewsAnchor
  triggerEventKey?: string | null
  requireSessionPlan?: boolean
}>

export type AnalysisOutputValidationResult =
  | Readonly<{ ok: true; value: ValidatedAnalysisModelOutput; redactions: readonly AnalysisOutputRedaction[]; notApplicable?: readonly AnalysisRuleNotApplicable[]
    contentNotes?: readonly AnalysisContentNote[] }>
  | Readonly<{ ok: false; errorCode: typeof MARKET_ANALYSIS_ERROR_CODES.invalidJson | typeof MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema | typeof MARKET_ANALYSIS_ERROR_CODES.missingEvidence | typeof MARKET_ANALYSIS_ERROR_CODES.unsafeOutput; rule?: AnalysisValidationRule | AnalysisShapeDefect; detail?: AnalysisProbabilityDefect | string
    repairHint?: string
    }>

export const analysisOutputTopLevelKeys = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const requiredOutputKeys = analysisOutputTopLevelKeys.filter((key) => key !== 'divergences' && key !== 'sessionPlan')

function validatorConfig(): OutputValidatorConfig {
  return {
    errorCodes: {
      invalidJson: MARKET_ANALYSIS_ERROR_CODES.invalidJson,
      invalidOutputSchema: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
      missingEvidence: MARKET_ANALYSIS_ERROR_CODES.missingEvidence
    },
    maximumOutputBytes: marketAnalysisValidationPolicy.maximumOutputBytes,
    maximumFieldCharacters: marketAnalysisValidationPolicy.maximumFieldCharacters,
    maximumCollectionItems: marketAnalysisValidationPolicy.maximumCollectionItems,
    scenarioHorizons: marketAnalysisValidationPolicy.scenarioHorizons,
    directionHorizons: marketAnalysisValidationPolicy.directionHorizons,
    analysisDirectionKeys: marketAnalysisValidationPolicy.analysisDirectionKeys,
    directionAdviceKeys: marketAnalysisValidationPolicy.directionAdviceKeys,
    directionConfidences: marketAnalysisValidationPolicy.directionConfidences,
    modelPredictionStatus: marketAnalysisValidationPolicy.modelPredictionStatus,
    scenarioAssets: ['BTC', 'ETH'],
    sectionFields: marketAnalysisSectionFields,
    conclusionWrittenKeys: marketAnalysisConclusionFields.writtenKeys,
    topLevelKeys: analysisOutputTopLevelKeys,
    requiredOutputKeys,
    unsafeOutput: {
      ...marketAnalysisUnsafeOutputPolicy,
      redactionMarker: 'MI_ANALYSIS_REDACTION'
    },
    internalReasonCodes: analysisInternalReasonCodes,
    probabilityCitation: analysisProbabilityCitationPolicy,
    contentChecks: contentCheckSlotsFromContributions(capabilityAnalysisHookContributions),
    isMarketReactionFact: (fact) => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [
      (record, trigger) => sessionPlanDefect(record, trigger?.requireSessionPlan === true ? trigger.triggerKey : undefined)
    ],
    divergencesShapeCheck: (value, maximumCollectionItems) =>
      isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

export function validateAnalysisModelOutput(
  input: string,
  snapshot: FrozenAnalysisEvidence,
  focus?: TriggerFocus,
  trigger?: AnalysisValidationTrigger,
  options?: Readonly<{ settleContent?: boolean }>
): AnalysisOutputValidationResult {
  const result = validateAnalysisOutput<ValidatedAnalysisModelOutput>(
    input,
    snapshot,
    validatorConfig(),
    focus,
    trigger,
    options
  ) as AnalysisOutputValidationResult
  // 触发锚点「读不到」的具名原因由编排器给（账本没有 story 锚点 / 没有账本行）；能力槽位只认
  // 快照里的新闻触发指针，这里把锚点缺席的原因码还原成触发者原话（行为与旧校验器一致）。
  if (result.ok && trigger?.moduleId === 'news-sentiment' && trigger.newsAnchor?.state === 'absent'
    && result.notApplicable !== undefined) {
    const rule = analysisValidationRules.newsSentimentTriggerFact
    const reasonCode = trigger.newsAnchor.reasonCode
    return {
      ...result,
      notApplicable: result.notApplicable.map(note =>
        note.rule === rule && note.reasonCode === 'news-sentiment-anchor-not-provided'
          ? { ...note, reasonCode }
          : note)
    }
  }
  return result
}

export function formatMarketAnalysisAcceptanceMarker(details: Readonly<{
  valid: number
  rejectedUnsafe: number
  rejectedMissingEvidence: number
}>): string {
  return JSON.stringify({
    marker: 'MI_ANALYSIS_ACCEPTANCE',
    package: 'MI-A01',
    event: 'output-validator',
    status: 'pass',
    details
  })
}
