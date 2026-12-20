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
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'
import {
  validateAnalysisOutput,
  type OutputValidatorConfig
} from '@platform/ai/analysis-run/validation/outputValidator'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'

import {
  analysisOutputValidationPolicy,
  marketAnalysisUnsafeOutputPolicy,
  mergeAnalysisModelVocabulary
} from '@capabilities/shared-contracts'
import {
  analysisProfileTexts,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_ERROR_CODES,
  MARKET_ANALYSIS_POLICY_PATH_METRICS,
  marketAnalysisConclusionFields,
  marketAnalysisSectionFields
} from '@capabilities/briefing/browser'
import { isAnalysisDivergenceBlock, isMarketReactionFact } from '@capabilities/market-watch'

import { DERIVATIVES_DOG_AGENT_ID } from '../agents/roles'
import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningProfile } from './positioningProfile'

/**
 * derivatives 第 3 批 base 钩子的已实现部分（matchTrigger / buildPrompt）。
 *
 * 只走能力内公开内容与平台契约：档位取 `positioningProfile`（六问题面、切片白名单、
 * 四段顺序），导读正文取 briefing 生成表里的 `06-positioning.md`（唯一正文来源仍是
 * `capabilities/derivatives/analysis/profiles/06-positioning.md`，此处只按公开入口读常量，
 * 不抄第二份）。共享规则/消息外壳由平台骨架拼，能力只给材料。
 *
 * `validateOutput` 接平台形状/引用/脱敏/百分数引用骨架；derivatives 专属领域内容判据
 * 目前为空（产品侧也没有 derivatives 专属 contentChecks），这里不造空规则、不写句式/词表闸。
 * `buildSnapshot` 按架构裁定 §4.1.14 ①（C）在 `positioningSnapshot.ts`：运行时由
 * `configureDerivativesRuntime` 注入，读本能力与 dependsOn（market-watch/funds-ledger/event-watch）
 * 的公开读口；sentiment/macro-research 是反向依赖，不进本快照的读口。
 */
type PositioningAnalysisId = 'open-interest' | 'funding-rate'

/** 与 briefing 分析导读表 `analysisProfilesByModuleId` 的 06-positioning@1 同字。 */
export const POSITIONING_PROMPT_VERSION = '06-positioning@1'
/** 与产品 `agentSkills` 的 `positioning-skill-v1` 同字。 */
export const POSITIONING_SKILL_VERSION = 'positioning-skill-v1'

const POSITIONING_ANALYSIS_IDS: readonly PositioningAnalysisId[] = Object.freeze([
  'open-interest',
  'funding-rate'
])

const SIGNAL_PREFIX_OF: Readonly<Record<PositioningAnalysisId, string>> = Object.freeze({
  'open-interest': 'signal.open-interest.',
  'funding-rate': 'signal.funding-rate.'
})

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

/** 合约域可读名表：hooks 槽位与 buildPrompt 共用这一份，不再各建一份。 */
export const derivativesReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(derivativesAnalysisVocabulary.metric),
  positioningState: localizedZh(derivativesAnalysisVocabulary.positioningState),
  caveat: localizedZh(derivativesAnalysisVocabulary.caveat)
})

/**
 * 触发门闸：与产品 `analysisCapabilityIdentityOfTrigger` 同一判据。
 *
 * - `signal.open-interest.*` / `signal.funding-rate.*` 按信号段归对应身份；
 * - 带 `moduleId`（或信号段）为 `open-interest` / `funding-rate` 的手动键归对应身份；
 * - 不带模块的手动键、`schedule.*`、新闻键与别的模块信号一律不认领。
 */
export function matchPositioningTrigger(
  analysisId: PositioningAnalysisId,
  input: AnalysisTriggerInput
): AnalysisTriggerMatch | undefined {
  if (input.analysisKind === 'news' || input.triggerKey.startsWith('news.')) return undefined
  const triggerKey = input.triggerKey.trim()
  if (triggerKey.length === 0) return undefined
  const moduleId = input.moduleId
    ?? (triggerKey.startsWith('signal.') ? triggerKey.split('.')[1] : undefined)
  const prefix = SIGNAL_PREFIX_OF[analysisId]
  const matched = moduleId === analysisId
    || triggerKey === prefix
    || triggerKey.startsWith(prefix)
  if (!matched) return undefined
  return Object.freeze({
    capabilityId: 'derivatives',
    analysisKind: 'market',
    analysisId,
    profileId: positioningProfile.id,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
  })
}

/** 两条身份各自的门闸：先绑身份再交给注册表。 */
export function positioningTriggerMatcher(analysisId: PositioningAnalysisId): (
  input: AnalysisTriggerInput
) => AnalysisTriggerMatch | undefined {
  return (input) => matchPositioningTrigger(analysisId, input)
}

function localizedQuestion(
  question: Readonly<{ zh: string; en: string }>,
  language: string
): string {
  return language === 'en-US' ? question.en : question.zh
}

function questionsSection(language: string): string {
  return positioningProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 切片口径：每问带哪些读数、只许引用哪些标的；空数组＝不带新读数。 */
function slicesSection(): string {
  return positioningProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const subjects = question.subjects === undefined
        ? ''
        : `；只许引用标的：${question.subjects.join('、')}`
      return `- ${question.id}: ${metrics}${subjects}`
    })
    .join('\n')
}

function profileSection(): string {
  return [
    `档位：${positioningProfile.id}`,
    `四段顺序：${positioningProfile.narrative.sections.map(section => section.key).join(' → ')}`,
    `建议问：${positioningProfile.planQuestionId}；方向问：${positioningProfile.chipQuestionId}`,
    `技能：${POSITIONING_SKILL_VERSION}（戌狗：${DERIVATIVES_DOG_AGENT_ID}）`
  ].join('\n')
}

/** 导读正文：唯一来源是 `analysis/profiles/06-positioning.md`，经 briefing 生成表零 IO 读取。 */
function guideSection(): string {
  const text = analysisProfileTexts['06-positioning.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

export async function buildPositioningPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const sections = [
    Object.freeze({ id: 'guide', text: guideSection() }),
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection() })
  ]
  return Object.freeze({
    profileId: positioningProfile.id,
    promptVersion: POSITIONING_PROMPT_VERSION,
    skillVersion: POSITIONING_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([]),
    sections: Object.freeze(sections),
    outputContract: JSON.stringify(analysisPromptSchemaExample(analysisOutputValidationPolicy)),
    readableNames: derivativesReadableNames
  })
}

export { POSITIONING_ANALYSIS_IDS }

const ANALYSIS_OUTPUT_TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_OUTPUT_KEYS = ANALYSIS_OUTPUT_TOP_LEVEL_KEYS.filter(key => key !== 'divergences' && key !== 'sessionPlan')

/**
 * 读者可见正文不许出现的内部原因码闭集（数据源查询失败码 + 上下文缺口码）。
 * 这是读者可见文本校验的数据闭集，不是措辞白名单；等平台统一收走前与其余市场线同表。
 */
const DERIVATIVES_INTERNAL_REASON_CODES: readonly string[] = Object.freeze([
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

const probabilityCitationPolicy = Object.freeze({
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
    internalReasonCodes: DERIVATIVES_INTERNAL_REASON_CODES,
    probabilityCitation: probabilityCitationPolicy,
    // derivatives 专属 contentChecks 目前为空：其它能力的领域 contentChecks 由平台校验装配统一合并；
    // 这里不引别包的规则、也不造空规则。
    contentChecks: [],
    isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [record => sessionPlanDefect(record)],
    divergencesShapeCheck: (value, maximumCollectionItems) => isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

/**
 * 本能力 base.validateOutput：平台形状/引用/脱敏/百分数引用骨架 + 本档领域规则。
 * derivatives 的专属领域判据为空，因此这里只接平台骨架；不接受/拒绝口径与产品现 validator 对齐。
 */
export async function validatePositioningOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(derivativesAnalysisVocabulary)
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
