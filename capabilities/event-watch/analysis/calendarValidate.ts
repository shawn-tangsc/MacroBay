import type {
  AnalysisSelfReviewContext,
  AnalysisValidateContext,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisSectionFieldsOf } from '@platform/ai/analysis-run/contracts/analysisOutputShape'
import type {
  Catalyst,
  DirectionAdvice,
  EvidenceClaim,
  FactClaim,
  Hypothesis,
  ReactionClaim,
  Scenario
} from '@platform/ai/analysis-run/contracts/analysisOutput'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { validateAnalysisOutput, type OutputValidatorConfig } from '@platform/ai/analysis-run/validation/outputValidator'
import type { ProbabilityCitationDefectPolicy } from '@platform/ai/analysis-run/validation/probabilityCitation'
import {
  analysisOutputValidationPolicy,
  marketAnalysisUnsafeOutputPolicy,
  mergeAnalysisModelVocabulary,
  isScheduledSlotTriggerKey
} from '@capabilities/shared-contracts'
import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_ERROR_CODES,
  MARKET_ANALYSIS_POLICY_PATH_METRICS,
  marketAnalysisConclusionFields,
  marketAnalysisSectionFields
} from '@capabilities/briefing/browser'

import { eventWatchAnalysisVocabulary } from './analysisVocabulary'
import { calendarContentChecks } from './calendarContentChecks'

/**
 * event-watch 日历档 `validateOutput`：平台 `validateAnalysisOutput` 骨架 + 日历领域规则。
 *
 * 配置逐项对齐产品 `analysisOutputValidator`：顶层键与必填键、段落键表、方向枚举、不安全输出
 * 脱敏、概率与散文百分数出处、读者可见机器写法（内部原因码闭集）。领域内容判据只有日历自己的
 * `calendarContentChecks`（发布锚点与读数覆盖、日历事件键）；其它能力的 contentChecks 由平台
 * 校验装配统一合并，这里不引别包。`isMarketReactionFact` / 背离块形状 / 两段动作形状是跨能力
 * 纯形状判据：按依赖方向不能 import（market-watch、market-open 都 dependsOn event-watch），
 * 这里按同一口径内联；等公共形状下沉 shared-contracts 后改引。
 */
export const calendarOutputTopLevelKeys = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const requiredOutputKeys = calendarOutputTopLevelKeys.filter(key => key !== 'divergences' && key !== 'sessionPlan')

const calendarSectionFields = Object.freeze({
  nextCatalysts: analysisSectionFieldsOf<Catalyst>({ statement: true, evidenceRefIds: true }, { calendarEventKey: true }),
  knownFacts: analysisSectionFieldsOf<FactClaim>({ factId: true, statement: true, evidenceRefIds: true }, {}),
  marketReaction: analysisSectionFieldsOf<ReactionClaim>({ statement: true, factIds: true, evidenceRefIds: true }, {}),
  directions: analysisSectionFieldsOf<DirectionAdvice>(
    { horizon: true, direction: true, rationale: true, confidence: true, evidenceRefIds: true }, {}
  ),
  transmissionHypotheses: analysisSectionFieldsOf<Hypothesis>({ statement: true, evidenceRefIds: true }, {}),
  supportingEvidence: analysisSectionFieldsOf<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  counterEvidence: analysisSectionFieldsOf<EvidenceClaim>({ statement: true, evidenceRefId: true }, {}),
  scenarios: analysisSectionFieldsOf<Scenario>(
    { asset: true, horizon: true, baseCase: true, conditions: true, invalidation: true, status: true }, {}
  )
})

const conclusionWrittenKeys = [
  'direction', 'summary', 'change', 'causalChain', 'conditions', 'macro', 'evidenceStrength', 'dataGaps'
] as const

const calendarProbabilityCitation: ProbabilityCitationDefectPolicy<string> = Object.freeze({
  policyProbabilityMetric: MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability,
  defects: Object.freeze({
    absent: 'policy-probability-absent',
    conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
    proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
  })
})

/** 读者可见正文不许出现的内部原因码闭集（与产品分析校验器同一份；含全部查询不可用码与上下文缺口）。 */
const calendarInternalReasonCodes: readonly string[] = Object.freeze([
  'calendar-query-unavailable',
  'capital-conditions-query-unavailable',
  'fear-greed-query-unavailable',
  'footprint-density-query-unavailable',
  'dvol-query-unavailable',
  'btc-price-query-unavailable',
  'liquidation-map-reference-query-unavailable',
  'long-short-ratio-query-unavailable',
  'vix-query-unavailable',
  'funding-rate-history-query-unavailable',
  'market-divergence-query-unavailable',
  'open-interest-history-query-unavailable',
  'option-skew-query-unavailable',
  ...Object.values(MARKET_ANALYSIS_CONTEXT_CAVEATS)
])

/** 与 market-watch `marketReactionEvidencePolicy` 同值（价格反应只认 price-return 且 fresh）。 */
function isCalendarReactionFact(fact: Readonly<{ metric: string; freshness?: string }>): boolean {
  return fact.metric.startsWith('price-return') && fact.freshness === 'fresh'
}

/** 与 market-watch `isAnalysisDivergenceBlock` 同形的可选块形状判据。 */
function isCalendarDivergenceBlock(value: unknown, maximumItems: number): boolean {
  const stances = ['diverging', 'not-diverging']
  return Array.isArray(value) && value.length <= maximumItems && value.every((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false
    const keys = Object.keys(entry)
    if (keys.length !== 2 || !keys.every(key => key === 'pairId' || key === 'stance')) return false
    const candidate = entry as { pairId?: unknown; stance?: unknown }
    return typeof candidate.pairId === 'string' && candidate.pairId.trim().length > 0 && candidate.pairId.length <= 64
      && typeof candidate.stance === 'string' && stances.includes(candidate.stance)
  })
}

function isSessionPlanBlock(value: unknown): value is { avoid: string; suggested: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Record<string, unknown>
  return typeof record.avoid === 'string' && record.avoid.trim().length > 0
    && typeof record.suggested === 'string' && record.suggested.trim().length > 0
}

function calendarSessionPlanDefect(record: Record<string, unknown>, triggerKey: string | undefined): `shape:${string}` | undefined {
  if (typeof triggerKey === 'string' && isScheduledSlotTriggerKey(triggerKey)) {
    return isSessionPlanBlock(record.sessionPlan) ? undefined : 'shape:sessionPlan'
  }
  return record.sessionPlan === undefined || isSessionPlanBlock(record.sessionPlan) ? undefined : 'shape:sessionPlan'
}

function validatorConfig(): OutputValidatorConfig {
  return {
    errorCodes: {
      invalidJson: MARKET_ANALYSIS_ERROR_CODES.invalidJson,
      invalidOutputSchema: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema,
      missingEvidence: MARKET_ANALYSIS_ERROR_CODES.missingEvidence
    },
    maximumOutputBytes: analysisOutputValidationPolicy.maximumOutputBytes,
    maximumFieldCharacters: analysisOutputValidationPolicy.maximumFieldCharacters,
    maximumCollectionItems: analysisOutputValidationPolicy.maximumCollectionItems,
    scenarioHorizons: analysisOutputValidationPolicy.scenarioHorizons,
    directionHorizons: analysisOutputValidationPolicy.directionHorizons,
    analysisDirectionKeys: analysisOutputValidationPolicy.analysisDirectionKeys,
    directionAdviceKeys: analysisOutputValidationPolicy.directionAdviceKeys,
    directionConfidences: analysisOutputValidationPolicy.directionConfidences,
    modelPredictionStatus: analysisOutputValidationPolicy.modelPredictionStatus,
    scenarioAssets: ['BTC', 'ETH'],
    sectionFields: calendarSectionFields,
    conclusionWrittenKeys,
    topLevelKeys: calendarOutputTopLevelKeys,
    requiredOutputKeys,
    unsafeOutput: {
      ...marketAnalysisUnsafeOutputPolicy,
      redactionMarker: 'MI_ANALYSIS_REDACTION'
    },
    internalReasonCodes: calendarInternalReasonCodes,
    probabilityCitation: calendarProbabilityCitation,
    contentChecks: [calendarContentChecks],
    isMarketReactionFact: fact => isCalendarReactionFact(fact),
    extraShapeChecks: [
      (record, trigger) => calendarSessionPlanDefect(record, trigger?.requireSessionPlan === true ? trigger.triggerKey : undefined)
    ],
    divergencesShapeCheck: (value, maximumCollectionItems) => isCalendarDivergenceBlock(value, maximumCollectionItems)
  }
}

export async function validateCalendarEventOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict<unknown>> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(eventWatchAnalysisVocabulary)
  const changeValues = input.snapshot.change === undefined
    ? undefined
    : changeValuesForPrompt(input.snapshot.change, language, {
      isUnchanged: isUnchangedSnapshot,
      printedValuePairs: (change, locale) => printedChangeValuePairs(change, readableNames, locale)
    })
  const result = validateAnalysisOutput<unknown>(
    JSON.stringify(input.output),
    {
      facts: input.snapshot.facts,
      evidenceRefs: input.snapshot.evidenceRefs,
      ...(changeValues === undefined ? {} : { changeValues }),
      ...(input.snapshot.trigger === undefined ? {} : { trigger: input.snapshot.trigger })
    },
    validatorConfig(),
    resolveTriggerFocus(input.snapshot),
    {
      moduleId: input.run.moduleId ?? null,
      triggerKey: input.run.triggerKey,
      triggerEventKey: input.run.triggerEventKey ?? null
    },
    { settleContent: input.settleContent === true }
  )
  if (result.ok) {
    return {
      ok: true,
      output: result.value,
      ...(result.redactions === undefined ? {} : { redactions: result.redactions }),
      ...(result.notApplicable === undefined ? {} : { notApplicable: result.notApplicable }),
      ...(result.contentNotes === undefined ? {} : { contentNotes: result.contentNotes })
    }
  }
  return {
    ok: false,
    errorCode: result.errorCode,
    detailCode: result.detail ?? result.rule ?? result.errorCode,
    ...(result.rule === undefined ? {} : { rule: result.rule }),
    ...(result.detail === undefined ? {} : { detail: result.detail })
  }
}

/** 日历档没有专属自审回合：槽位显式返回 undefined（不阻断发布）。 */
export function calendarSelfReview(input: AnalysisSelfReviewContext): undefined {
  void input
  return undefined
}
