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
  validateAnalysisOutput,
  type OutputValidatorConfig
} from '@platform/ai/analysis-run/validation/outputValidator'
import { changeValuesForPrompt } from '@platform/ai/analysis-run/validation/changeValues'
import { isUnchangedSnapshot, printedChangeValuePairs } from '@platform/ai/analysis-run/freeze/snapshotChange'
import { resolveTriggerFocus } from '@platform/ai/analysis-run/run/triggerFocus'
import { isAnalysisDivergenceBlock, isMarketReactionFact } from '@capabilities/market-watch'

import { SENTIMENT_TIGER_AGENT_ID } from '../agents/roles'
import { sentimentAnalysisVocabulary } from './analysisVocabulary'
import { fearGreedProfile } from './fearGreedProfile'

/** 与 briefing 分析导读表 `analysisProfilesByModuleId` 的 03-fear-greed@1 同字。 */
export const FEAR_GREED_PROMPT_VERSION = '03-fear-greed@1'
/** 与角色技能表（`capabilities/sentiment/agents/roles.ts`）的 fear-greed 技能 id 同字。 */
export const FEAR_GREED_SKILL_VERSION = 'fear-greed-skill-v1'

/** 恐贪与偏斜的信号共用 `signal.fear-greed.` 一个模块前缀（同一模块、同一 rule 前缀）。 */
export const FEAR_GREED_SIGNAL_TRIGGER_PREFIX = 'signal.fear-greed.'

/**
 * 恐贪与偏斜的领域规则（§4.1.15 ①：共享骨架/共享规则归平台，领域判据退回能力 `systemRules`）。
 * 口径来自 `03-fear-greed.md` 的「这条线不许写什么」：指数与偏斜是两半，不相加、不互相印证；
 * 指数点位不是价格方向；读不到的那一路具名写缺口，不补数、不猜方向。
 */
export const FEAR_GREED_PROMPT_RULES = '只用本次冻结证据里的读数判断恐惧与贪婪与期权偏斜：先看指数与档位，再逐路核对六路证据是否一致，最后落到观察点；指数与偏斜是两回事，不相加、不互相印证；不把指数点位当价格方向；缺哪一路就写明是哪一路、什么原因，不补数、不猜方向。'

export const FEAR_GREED_PROMPT_SYSTEM_RULES: readonly string[] = Object.freeze([
  FEAR_GREED_PROMPT_RULES
])

/**
 * 领域输出契约扩展（§4.1.15）：平台 `prompt/buildPrompt` 负责通用字段骨架/共享规则，
 * 能力只交恐惧贪婪与期权偏斜特有的约束，不再整份复制 `analysisPromptSchemaExample`。
 */
export const FEAR_GREED_OUTPUT_CONTRACT = [
  '领域扩展（恐惧与贪婪）：沿用平台通用顶层字段，不新增字段。指数与期权偏斜是两路独立证据，不相加、不互相印证；指数点位不是价格方向；缺哪一路写进 `conclusion.dataGaps` 并说明它如何影响置信度，不补数、不猜方向。',
  '- 可选 divergences：仅当你对某对背离的判断与卡片不同时写，每项 { pairId, stance }；pairId 只能是输入 divergence-<pairId> 事实的 pairId 原文，stance 只能是 diverging 或 not-diverging；不写不算相反。'
].join('\n')

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

/** 情绪域可读名表：hooks 槽位与 buildPrompt 共用这一份，不再各建一份。 */
export const sentimentReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(sentimentAnalysisVocabulary.metric),
  caveat: localizedZh(sentimentAnalysisVocabulary.caveat),
  fearGreedBand: localizedZh(sentimentAnalysisVocabulary.fearGreedBand)
})

/**
 * 触发门闸：与产品 `analysisCapabilityIdentityOfTrigger` 同一判据。
 *
 * - `signal.fear-greed.*`（指数换档、偏斜阈值）按信号段归本身份；
 * - 任何带 `moduleId: 'fear-greed'` 的触发（手动键等）归本身份；
 * - 不带模块的手动键、新闻键与别的模块信号一律不认领。
 */
export function matchFearGreedTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  if (input.analysisKind === 'news' || input.triggerKey.startsWith('news.')) return undefined
  const triggerKey = input.triggerKey.trim()
  if (triggerKey.length === 0) return undefined
  const moduleId = input.moduleId
    ?? (triggerKey.startsWith('signal.') ? triggerKey.split('.')[1] : undefined)
  const matched = moduleId === 'fear-greed' || triggerKey.startsWith(FEAR_GREED_SIGNAL_TRIGGER_PREFIX)
  if (!matched) return undefined
  return Object.freeze({
    capabilityId: 'sentiment',
    analysisKind: 'market',
    analysisId: 'fear-greed',
    profileId: fearGreedProfile.id,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId })
  })
}

function localizedQuestion(
  question: Readonly<{ zh: string; en: string }>,
  language: string
): string {
  return language === 'en-US' ? question.en : question.zh
}

function questionsSection(language: string): string {
  return fearGreedProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 切片口径：每问带哪些读数、是否只看最近 24 小时、标的范围与切空时点名的家族。 */
function slicesSection(language: string): string {
  return fearGreedProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const recent = question.recentEvents === true ? '；只看最近 24 小时' : ''
      const subjects = question.subjects === undefined ? '' : `；只许引用标的：${question.subjects.join('、')}`
      const family = question.family === undefined
        ? ''
        : `；切空家族：${language === 'en-US' ? question.family.en : question.family.zh}`
      return `- ${question.id}: ${metrics}${recent}${subjects}${family}`
    })
    .join('\n')
}

function profileSection(): string {
  return [
    `档位：${fearGreedProfile.id}`,
    `四段顺序：${fearGreedProfile.narrative.sections.map(section => section.key).join(' → ')}`,
    `建议问：${fearGreedProfile.planQuestionId}；方向问：${fearGreedProfile.chipQuestionId}`,
    `技能：${FEAR_GREED_SKILL_VERSION}（寅虎：${SENTIMENT_TIGER_AGENT_ID}）`
  ].join('\n')
}

function guideSection(): string {
  const text = analysisProfileTexts['03-fear-greed.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

/**
 * 本能力 base.buildPrompt：只交 profile 文本/profileId/版本、sections、领域 systemRules、
 * readableNames 与 outputSchemaVersion；共享骨架、共享规则与完整输出契约由平台渲染层补齐，
 * 这里只给 `outputContract` 的领域扩展（§4.1.15 ①）。
 */
export async function buildFearGreedPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  return Object.freeze({
    profileId: fearGreedProfile.id,
    promptVersion: FEAR_GREED_PROMPT_VERSION,
    skillVersion: FEAR_GREED_SKILL_VERSION,
    outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,
    systemRules: FEAR_GREED_PROMPT_SYSTEM_RULES,
    sections: Object.freeze([
      Object.freeze({ id: 'guide', text: guideSection() }),
      Object.freeze({ id: 'profile', text: profileSection() }),
      Object.freeze({ id: 'questions', text: questionsSection(language) }),
      Object.freeze({ id: 'slices', text: slicesSection(language) })
    ]),
    outputContract: FEAR_GREED_OUTPUT_CONTRACT,
    readableNames: sentimentReadableNames
  })
}

const ANALYSIS_OUTPUT_TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_OUTPUT_KEYS = ANALYSIS_OUTPUT_TOP_LEVEL_KEYS.filter(key => key !== 'divergences' && key !== 'sessionPlan')

/**
 * 读者可见正文不许出现的内部原因码闭集（数据源查询失败码 + 上下文缺口码）。
 * 这是读者可见文本校验的数据闭集，不是措辞白名单；等平台统一收走前与其余市场线同表。
 */
const SENTIMENT_INTERNAL_REASON_CODES: readonly string[] = Object.freeze([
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
    internalReasonCodes: SENTIMENT_INTERNAL_REASON_CODES,
    probabilityCitation: probabilityCitationPolicy,
    // 恐贪专属 contentChecks 目前为空：`sentimentNotWeighed` 归舆情线、背离归 market-watch，
    // 其它能力的领域 contentChecks 由平台校验装配统一合并；这里不引别包、也不造空规则。
    contentChecks: [],
    isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [(record) => sessionPlanDefect(record)],
    divergencesShapeCheck: (value, maximumCollectionItems) => isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

/**
 * 本能力 base.validateOutput：平台形状/引用/脱敏/概率引用骨架 + 本档领域规则。
 * 恐贪的专属领域判据为空，因此这里只接平台骨架；其它能力的内容项由平台校验装配统一合并。
 */
export async function validateFearGreedOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(sentimentAnalysisVocabulary)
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
