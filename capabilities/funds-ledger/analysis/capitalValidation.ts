/**
 * funds-ledger（未羊 · 资金账房）分析 base 的 `validateOutput`：平台形状/语言/脱敏/引用/概率引用
 * 骨架 + 本能力输出契约；不写句式或词表式内容闸。
 *
 * 领域内容检查（背离、舆情权衡、日历事件键）归各自能力声明的内容槽位，由平台校验装配统一合并，
 * 这里只带资金面自己的槽位（当前没有专属内容判据）。
 *
 * 迁移期约定：输出段落键表、错误码与内部原因码当前仍定义在 `briefing`（`analysisOutputSectionFields`
 * / `MARKET_ANALYSIS_ERROR_CODES`）和产品侧；`briefing` 依赖 `funds-ledger`（连续交易日判据），
 * 本包不能反向 import，故这份输出形状表暂在这里与产品校验器同值声明，待这些契约下沉
 * `@capabilities/shared-contracts` 后改为引用。
 */
import type {
  AnalysisValidateContext,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  analysisOutputValidationPolicy,
  marketAnalysisUnsafeOutputPolicy,
  mergeAnalysisModelVocabulary
} from '@capabilities/shared-contracts'
import { isAnalysisDivergenceBlock, isMarketReactionFact } from '@capabilities/market-watch'
import {
  validateAnalysisOutput,
  type OutputValidatorConfig
} from '@platform/ai/analysis-run/validation/outputValidator'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'

import { fundsLedgerAnalysisVocabulary } from './analysisVocabulary'

export const CAPITAL_OUTPUT_TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_OUTPUT_KEYS = CAPITAL_OUTPUT_TOP_LEVEL_KEYS.filter(
  key => key !== 'divergences' && key !== 'sessionPlan'
)

/** 与 `briefing` 的 `marketAnalysisSectionFields` 同值的段落键表（迁移期声明，见文件头）。 */
const CAPITAL_SECTION_FIELDS = Object.freeze({
  nextCatalysts: Object.freeze({ required: ['statement', 'evidenceRefIds'], optional: ['calendarEventKey'] }),
  knownFacts: Object.freeze({ required: ['factId', 'statement', 'evidenceRefIds'], optional: [] }),
  marketReaction: Object.freeze({ required: ['statement', 'factIds', 'evidenceRefIds'], optional: [] }),
  directions: Object.freeze({ required: ['horizon', 'direction', 'rationale', 'confidence', 'evidenceRefIds'], optional: [] }),
  transmissionHypotheses: Object.freeze({ required: ['statement', 'evidenceRefIds'], optional: [] }),
  supportingEvidence: Object.freeze({ required: ['statement', 'evidenceRefId'], optional: [] }),
  counterEvidence: Object.freeze({ required: ['statement', 'evidenceRefId'], optional: [] }),
  scenarios: Object.freeze({
    required: ['asset', 'horizon', 'baseCase', 'conditions', 'invalidation', 'status'],
    optional: []
  })
})

const CAPITAL_CONCLUSION_WRITTEN_KEYS = Object.freeze([
  'direction', 'summary', 'change', 'causalChain', 'conditions', 'macro', 'evidenceStrength', 'dataGaps'
])

/** 资金面快照 + 上下文能出现的机器原因码（读者正文不许出现）。 */
const CAPITAL_INTERNAL_REASON_CODES: readonly string[] = Object.freeze([
  'capital-conditions-query-unavailable',
  'market-divergence-query-unavailable',
  'etf-unavailable',
  'query-unavailable',
  'query-empty',
  'max-items-truncated',
  'source-health-unavailable',
  'evidence-unavailable',
  'not-comparable'
])

const CAPITAL_ERROR_CODES = Object.freeze({
  invalidJson: 'analysis-invalid-json',
  invalidOutputSchema: 'analysis-invalid-output-schema',
  missingEvidence: 'analysis-missing-evidence'
})

const CAPITAL_PROBABILITY_CITATION = Object.freeze({
  policyProbabilityMetric: 'policy-implied-probability',
  defects: Object.freeze({
    absent: 'policy-probability-absent',
    conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
    proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
  })
})

/** 参考 action 的 `sessionPlan` 若出现必须是完整的 avoid/suggested 两段；资金面不是盘口档。 */
function sessionPlanDefect(record: Record<string, unknown>): `shape:${string}` | undefined {
  if (record.sessionPlan === undefined) return undefined
  const value = record.sessionPlan
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return 'shape:sessionPlan'
  const plan = value as { avoid?: unknown; suggested?: unknown }
  const complete = typeof plan.avoid === 'string' && plan.avoid.trim().length > 0
    && typeof plan.suggested === 'string' && plan.suggested.trim().length > 0
  return complete ? undefined : 'shape:sessionPlan'
}

function capitalValidatorConfig(): OutputValidatorConfig {
  return {
    errorCodes: CAPITAL_ERROR_CODES,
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
    sectionFields: CAPITAL_SECTION_FIELDS,
    conclusionWrittenKeys: CAPITAL_CONCLUSION_WRITTEN_KEYS,
    topLevelKeys: CAPITAL_OUTPUT_TOP_LEVEL_KEYS,
    requiredOutputKeys: REQUIRED_OUTPUT_KEYS,
    unsafeOutput: {
      ...marketAnalysisUnsafeOutputPolicy,
      redactionMarker: 'MI_ANALYSIS_REDACTION'
    },
    internalReasonCodes: CAPITAL_INTERNAL_REASON_CODES,
    probabilityCitation: CAPITAL_PROBABILITY_CITATION,
    contentChecks: [],
    isMarketReactionFact: fact => isMarketReactionFact({
      metric: fact.metric,
      freshness: fact.freshness ?? ''
    }),
    extraShapeChecks: [(record) => sessionPlanDefect(record)],
    divergencesShapeCheck: (value, maximumCollectionItems) =>
      isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

/**
 * 资金面输出的领域校验入口：平台骨架 + 资金面输出契约 + 市场反应的行情读数判据。
 * 只报事实与结构问题，不截断、不替换模型输出。
 */
export async function validateCapitalOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(fundsLedgerAnalysisVocabulary)
  const changeValues = input.snapshot.change === undefined
    ? undefined
    : changeValuesForPrompt(input.snapshot.change, language, {
      isUnchanged: isUnchangedSnapshot,
      printedValuePairs: (change, locale) => printedChangeValuePairs(change, readableNames, locale)
    })
  const result = validateAnalysisOutput(
    JSON.stringify(input.output),
    {
      facts: input.snapshot.facts,
      evidenceRefs: input.snapshot.evidenceRefs,
      ...(changeValues === undefined ? {} : { changeValues }),
      ...(input.snapshot.trigger === undefined ? {} : { trigger: input.snapshot.trigger })
    },
    capitalValidatorConfig(),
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
      ...(result.redactions.length === 0 ? {} : { redactions: result.redactions }),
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
