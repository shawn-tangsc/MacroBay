import type { AnalysisValidateContext, AnalysisValidationVerdict } from '@platform/ai/analysis-run/contracts/hooks'
import { ANALYSIS_ERROR_CODES } from '@platform/ai/analysis-run/contracts/analysisErrorCodes'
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
import { marketAnalysisDirectionCopy } from '@platform/ai/analysis-run/prompt/directionCopy'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { validateAnalysisOutput, type OutputValidatorConfig } from '@platform/ai/analysis-run/validation/outputValidator'
import type { ProbabilityCitationDefectPolicy } from '@platform/ai/analysis-run/validation/probabilityCitation'
import { isAnalysisDivergenceBlock, isMarketReactionFact } from '@capabilities/market-watch'
import {
  analysisOutputValidationPolicy,
  marketAnalysisUnsafeOutputPolicy
} from '@capabilities/shared-contracts'

import { marketOpenAnalysisVocabulary } from './analysisVocabulary'
import { sessionPlanDefect } from './sessionOpenPlanRule'

/**
 * market-open 的输出校验：平台 `validateAnalysisOutput` 骨架 + 盘口自己的两段动作形状规则。
 *
 * 逐项对齐产品 `analysisOutputValidator` 在盘口档上的配置：顶层键与必填键、段落键表、方向
 * 枚举与中文话术、不安全输出脱敏、概率与散文百分数出处规则。盘口没有专属内容检查（第二轮
 * 两段齐是形状规则 `sessionPlanDefect`），contentChecks 留空。
 *
 * 触发信息从本次运行行来：盘口第一轮输出由第二轮补齐 `sessionPlan`，因此第一轮校验时
 * `requireSessionPlan` 为 false（与产品的 `lineContext.trigger` 一致）——只有写了但不完整才判错。
 * 校验不改写、不拦截模型内容：只把形状/引用/安全底线的问题以平台 verdict 交回平台。
 */

export const sessionOpenOutputTopLevelKeys = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const requiredOutputKeys = sessionOpenOutputTopLevelKeys.filter(key => key !== 'divergences' && key !== 'sessionPlan')

/**
 * 段落键表（schema 3）。与通用分析输出契约同一份形状；平台尚未持有这张表前在这里声明，
 * 平台迁入后改为从平台导入，避免各能力各抄一份。
 */
const sessionOpenSectionFields = Object.freeze({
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

/**
 * 概率与百分数出处规则：平台机制，metric 与 defect 码由领域注入。
 *
 * 盘口的快照不需要政策路径事实（它不在五问白名单里），但散文百分数出处规则对所有输出都生效，
 * 所以这里仍给同一条策略；metric 值必须与产品一致，否则同一条输出在两套校验器下结论不同。
 */
const sessionOpenProbabilityCitation: ProbabilityCitationDefectPolicy<string> = Object.freeze({
  policyProbabilityMetric: 'policy-implied-probability',
  defects: Object.freeze({
    absent: 'policy-probability-absent',
    conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
    proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
  })
})

/** 正文里不许出现的机器写法：内部原因码闭集（盘口自己 + 五个读口查询码）。 */
const sessionOpenInternalReasonCodes: readonly string[] = Object.freeze([
  ...Object.keys(marketOpenAnalysisVocabulary.caveat),
  'calendar-query-unavailable',
  'capital-conditions-query-unavailable',
  'fear-greed-query-unavailable',
  'funding-rate-history-query-unavailable',
  'market-divergence-query-unavailable',
  'open-interest-history-query-unavailable',
  'option-skew-query-unavailable',
  'btc-price-query-unavailable'
])

function validatorConfig(): OutputValidatorConfig {
  return {
    errorCodes: {
      invalidJson: ANALYSIS_ERROR_CODES.invalidJson,
      invalidOutputSchema: ANALYSIS_ERROR_CODES.invalidOutputSchema,
      missingEvidence: ANALYSIS_ERROR_CODES.missingEvidence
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
    sectionFields: sessionOpenSectionFields,
    conclusionWrittenKeys,
    topLevelKeys: sessionOpenOutputTopLevelKeys,
    requiredOutputKeys,
    unsafeOutput: {
      ...marketAnalysisUnsafeOutputPolicy,
      redactionMarker: 'MI_ANALYSIS_REDACTION'
    },
    internalReasonCodes: sessionOpenInternalReasonCodes,
    probabilityCitation: sessionOpenProbabilityCitation,
    contentChecks: [],
    isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [
      (record, trigger) => sessionPlanDefect(record, trigger?.requireSessionPlan === true ? trigger.triggerKey : undefined)
    ],
    divergencesShapeCheck: (value, maximumCollectionItems) => isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

export function validateSessionOpenOutput(input: AnalysisValidateContext): AnalysisValidationVerdict<unknown> {
  const snapshot = input.snapshot
  const verdict = validateAnalysisOutput<unknown>(
    JSON.stringify(input.output),
    {
      facts: snapshot.facts,
      evidenceRefs: snapshot.evidenceRefs
    },
    validatorConfig(),
    resolveTriggerFocus(snapshot),
    {
      triggerKey: input.run.triggerKey,
      moduleId: input.run.moduleId ?? null,
      triggerEventKey: input.run.triggerEventKey ?? null,
      // 第一轮不要求 sessionPlan：第二轮补齐后由编排器合并，再按形状判。
      requireSessionPlan: false
    },
    { settleContent: input.settleContent === true }
  )
  if (verdict.ok) {
    return {
      ok: true,
      output: verdict.value,
      ...(verdict.redactions === undefined ? {} : { redactions: verdict.redactions }),
      ...(verdict.notApplicable === undefined ? {} : { notApplicable: verdict.notApplicable }),
      ...(verdict.contentNotes === undefined ? {} : { contentNotes: verdict.contentNotes })
    }
  }
  return {
    ok: false,
    errorCode: verdict.errorCode,
    detailCode: verdict.detail ?? verdict.rule ?? verdict.errorCode,
    ...(verdict.rule === undefined ? {} : { rule: verdict.rule }),
    ...(verdict.detail === undefined ? {} : { detail: verdict.detail })
  }
}

/** 盘口输出契约里的顶层键（供提示词/用例核对，不构成第二份真相）。 */
export const sessionOpenRequiredOutputKeys: readonly string[] = Object.freeze([...requiredOutputKeys])

/** 结论段的精确键集（供用例核对）。 */
export const sessionOpenConclusionKeys: readonly string[] = Object.freeze([...conclusionWrittenKeys].map(String))
