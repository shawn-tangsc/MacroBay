import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch,
  AnalysisValidateContext,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  validateAnalysisOutput,
  type OutputValidatorConfig
} from '@platform/ai/analysis-run/validation/outputValidator'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import {
  analysisProfileTexts,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_ERROR_CODES,
  MARKET_ANALYSIS_POLICY_PATH_METRICS,
  marketAnalysisConclusionFields,
  marketAnalysisSectionFields
} from '@capabilities/briefing/browser'
import {
  analysisOutputValidationPolicy,
  MARKET_ANALYSIS_CONTRACT_POLICY,
  marketAnalysisUnsafeOutputPolicy,
  mergeAnalysisModelVocabulary
} from '@capabilities/shared-contracts'
import {
  isAnalysisDivergenceBlock,
  isMarketReactionFact
} from '@capabilities/market-watch'

import { MACRO_RESEARCH_DRAGON_AGENT_ID } from '../agents/roles'
import {
  isMacroResearchAnalysisTrigger,
  MACRO_RESEARCH_MODULE_ID
} from '../contracts/analysisTrigger'
import { macroResearchAnalysisVocabulary } from './analysisVocabulary'
import { ustRatesProfile } from './ustRatesProfile'

/**
 * macro-research 第 3 批 base 钩子：matchTrigger / buildPrompt / validateOutput。
 *
 * 只走本包内容、已声明 dependsOn 的公开入口与平台契约；快照组装（`buildSnapshot`）
 * 等读口接线批次补齐，未交时由产品过渡基座兜底。
 */
export const MACRO_RESEARCH_PROMPT_VERSION = '02-ust-rates-policy-path@1'
export const MACRO_RESEARCH_SKILL_VERSION = 'macro-event-analysis-skill-v1'
export const MACRO_RESEARCH_PROMPT_RULES = '只用本次冻结证据里的读数判断利率与政策路径：先分清发布读数与市场定价，'
  + '市场定价不是官方预期；不把单日几个基点当趋势，不把美债收益率方向直接等同于币的方向；'
  + '缺哪一路就写明是哪一路、什么原因，不补数、不猜方向。'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

export const macroResearchReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(macroResearchAnalysisVocabulary.metric),
  subject: localizedZh(macroResearchAnalysisVocabulary.subject),
  caveat: localizedZh(macroResearchAnalysisVocabulary.caveat)
})

/**
 * 本能力触发门闸：两条精确信号键、每日宏观精确键，或带 `moduleId: 'ust-rates'` 的触发
 * （手动键 / 模块键）。未登记的 `signal.ust-rates.*` 不认领（沿用产品旧角色规则）。
 */
export function matchMacroResearchTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  if (!isMacroResearchAnalysisTrigger(input.triggerKey, input.moduleId)) return undefined
  return Object.freeze({
    capabilityId: 'macro-research',
    analysisKind: 'market',
    analysisId: MACRO_RESEARCH_MODULE_ID,
    profileId: ustRatesProfile.id,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
  })
}

function localizedQuestion(question: Readonly<{ zh: string; en: string }>, language: string): string {
  return language === 'en-US' ? question.en : question.zh
}

function guideSection(): string {
  const text = analysisProfileTexts['02-ust-rates-policy-path.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

function profileSection(): string {
  return [
    `档位：${ustRatesProfile.id}`,
    `六段顺序：${(ustRatesProfile.dragonSectionOrder ?? []).join(' → ')}`,
    `建议问：${ustRatesProfile.planQuestionId}；方向问：${ustRatesProfile.chipQuestionId}`,
    `技能：${MACRO_RESEARCH_SKILL_VERSION}（辰龙：${MACRO_RESEARCH_DRAGON_AGENT_ID}）`
  ].join('\n')
}

function questionsSection(language: string): string {
  return ustRatesProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 切片口径：每问带哪些读数、是否只看最近 24 小时、切空时点名的家族。 */
function slicesSection(): string {
  return ustRatesProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const recent = question.recentEvents === true ? '；只看最近 24 小时' : ''
      const family = question.family === undefined ? '' : `；切空家族：${question.family.zh}`
      return `- ${question.id}: ${metrics}${recent}${family}`
    })
    .join('\n')
}

/**
 * 领域输出契约扩展（§4.1.15）：平台 `prompt/buildPrompt` 负责通用字段骨架/共享规则，
 * 能力只交宏观/利率路径特有的约束，不再整份复制 `analysisPromptSchemaExample`。
 */
export const MACRO_RESEARCH_OUTPUT_CONTRACT = [
  '领域扩展（宏观/利率路径）：',
  '- 有政策路径事实时，conclusion.macro 必须以「政策与市场定价：」开头，逐项写下次会议日期、概率与档位、24 小时变化、政策目标区间、SEP 中位与会议日、上次票型；概率写水平约数并注明「市场定价」与截至时刻，缺失项写缺口；至少写出一条概率。',
  '- 可选 divergences：仅当你对某对背离的判断与卡片不同时写，每项 { pairId, stance }；pairId 只能是输入 divergence-<pairId> 事实的 pairId 原文，stance 只能是 diverging 或 not-diverging；不写不算相反。'
].join('\n')

/** 本能力 base.buildPrompt：档位题面、切片口径、领域导读与领域输出契约扩展都来自本包与 briefing 公开入口。 */
export async function buildMacroResearchPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  return Object.freeze({
    profileId: ustRatesProfile.id,
    promptVersion: MACRO_RESEARCH_PROMPT_VERSION,
    skillVersion: MACRO_RESEARCH_SKILL_VERSION,
    outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,
    systemRules: Object.freeze([MACRO_RESEARCH_PROMPT_RULES]),
    sections: Object.freeze([
      Object.freeze({ id: 'guide', text: guideSection() }),
      Object.freeze({ id: 'profile', text: profileSection() }),
      Object.freeze({ id: 'questions', text: questionsSection(language) }),
      Object.freeze({ id: 'slices', text: slicesSection() })
    ]),
    outputContract: MACRO_RESEARCH_OUTPUT_CONTRACT,
    readableNames: macroResearchReadableNames
  })
}

const ANALYSIS_OUTPUT_TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_OUTPUT_KEYS = ANALYSIS_OUTPUT_TOP_LEVEL_KEYS.filter(key => key !== 'divergences' && key !== 'sessionPlan')

const MACRO_RESEARCH_INTERNAL_REASON_CODES: readonly string[] = Object.freeze([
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

/** 政策路径概率引用与散文百分数出处：指标与缺陷码由本能力注入。 */
const macroProbabilityCitationPolicy = Object.freeze({
  policyProbabilityMetric: MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability,
  defects: Object.freeze({
    absent: 'policy-probability-absent',
    conclusionPercentage: 'conclusion-percentage-not-in-snapshot',
    proseNumberNotInSnapshot: 'prose-number-not-in-snapshot'
  })
})

function isSessionPlanBlock(value: unknown): value is { avoid: string; suggested: string } {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as { avoid?: unknown; suggested?: unknown }
  return typeof record.avoid === 'string' && record.avoid.trim().length > 0
    && typeof record.suggested === 'string' && record.suggested.trim().length > 0
}

/** 非盘口档：不写 sessionPlan 是正常的；写了但不完整才算错。 */
function sessionPlanDefect(record: Record<string, unknown>): `shape:${string}` | undefined {
  if (record.sessionPlan === undefined) return undefined
  return isSessionPlanBlock(record.sessionPlan) ? undefined : 'shape:sessionPlan'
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
    sectionFields: marketAnalysisSectionFields,
    conclusionWrittenKeys: marketAnalysisConclusionFields.writtenKeys,
    topLevelKeys: ANALYSIS_OUTPUT_TOP_LEVEL_KEYS,
    requiredOutputKeys: REQUIRED_OUTPUT_KEYS,
    unsafeOutput: {
      ...marketAnalysisUnsafeOutputPolicy,
      redactionMarker: 'MI_ANALYSIS_REDACTION'
    },
    internalReasonCodes: MACRO_RESEARCH_INTERNAL_REASON_CODES,
    probabilityCitation: macroProbabilityCitationPolicy,
    contentChecks: [],
    isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [record => sessionPlanDefect(record)],
    divergencesShapeCheck: (value, maximumCollectionItems) => isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

/**
 * 本能力 base.validateOutput：平台形状/引用/脱敏/概率引用骨架 + 本能力领域规则
 * （政策路径概率引用、散文百分数出处）。其它能力的领域 contentChecks 由平台校验装配统一合并；
 * 这里不引别包。
 */
export async function validateMacroResearchOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(macroResearchAnalysisVocabulary)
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
    validatorConfig(),
    resolveTriggerFocus(input.snapshot),
    {
      moduleId: input.run.moduleId ?? null,
      triggerKey: input.run.triggerKey,
      triggerEventKey: input.run.triggerEventKey ?? null
    },
    { settleContent: false }
  )
  if (result.ok) {
    return {
      ok: true,
      output: result.value,
      ...(result.redactions.length === 0 ? {} : { redactions: result.redactions }),
      ...(result.notApplicable === undefined ? {} : { notApplicable: result.notApplicable })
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
