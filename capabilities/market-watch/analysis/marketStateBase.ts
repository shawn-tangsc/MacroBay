import type {
  AnalysisPromptSpec,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch,
  AnalysisValidateContext,
  AnalysisValidationVerdict
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'
import {
  analysisProfilesByModuleId,
  analysisProfileTexts,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_ERROR_CODES,
  MARKET_ANALYSIS_POLICY_PATH_METRICS,
  marketAnalysisConclusionFields,
  marketAnalysisSectionFields
} from '@capabilities/briefing/browser'
import {
  analysisOutputValidationPolicy,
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

import { marketWatchAnalysisVocabulary } from './analysisVocabulary'
import { isAnalysisDivergenceBlock } from './analysisDivergenceConsistency'
import { marketStateContentChecks } from './marketStateContentChecks'
import { marketWatchReadableNames } from './marketStateReadableNames'
import { marketStateProfile } from './analysisSessionProfiles.marketState'
import { marketStateWeeklyProfile } from './analysisSessionProfiles.marketStateWeekly'
import { isMarketReactionFact } from './marketReactionEvidencePolicy'
import {
  MARKET_STATE_SIGNAL_TRIGGER_PREFIX,
  MARKET_STATE_WEEKLY_TRIGGER_PREFIX
} from './marketStateTriggerKeys'

export const MARKET_STATE_PROMPT_VERSION = 'market-state-v1'
export const MARKET_STATE_WEEKLY_PROMPT_VERSION = 'market-state-weekly-v1'
export const MARKET_STATE_SKILL_VERSION = 'market-state-skill-v1'

export const MARKET_STATE_PROMPT_RULES = '只用本次冻结证据里的读数判断市场状态：先证共振，再判性质，同步才往下判，落到观察点；判不出就写明缺哪条腿、样本不够还是过期，不补数、不猜方向。'

type MarketStateProfile = typeof marketStateProfile | typeof marketStateWeeklyProfile

/** 档位随触发键：周档走 `market-state-weekly`，其余（信号/手动模块）走盘中档。 */
export function marketStateProfileForTriggerKey(triggerKey: string): MarketStateProfile {
  return triggerKey.trim().startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX) ? marketStateWeeklyProfile : marketStateProfile
}

/**
 * 市场状态触发门闸：两条信号前缀 + 带本模块的手动键，其它一律不认领（含无模块的手动键归盘口）。
 * 返回 canonical 身份、模块与档位；`profileId` 让平台在合并槽位后仍能按档位分派。
 */
export function matchMarketStateTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  const triggerKey = input.triggerKey.trim()
  const isSignal = triggerKey.startsWith(MARKET_STATE_SIGNAL_TRIGGER_PREFIX)
  const isWeekly = triggerKey.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)
  const isManual = (triggerKey === 'manual.refresh' || triggerKey === 'manual.initial')
    && input.moduleId === 'market-state'
  if (!isSignal && !isWeekly && !(isManual || input.moduleId === 'market-state')) return undefined
  const profile = isWeekly ? marketStateWeeklyProfile : marketStateProfile
  return Object.freeze({
    capabilityId: 'market-watch',
    analysisKind: 'market',
    analysisId: 'market-state',
    profileId: profile.id,
    moduleId: 'market-state'
  })
}

function localizedQuestion(question: Readonly<{ zh: string; en: string }>, language: string): string {
  return language === 'en-US' ? question.en : question.zh
}

function profileSection(profile: MarketStateProfile): string {
  return [
    `档位：${profile.id}`,
    `四段顺序：${profile.narrative.sections.map(section => section.key).join(' → ')}`,
    `建议问：${profile.planQuestionId}；方向问：${profile.chipQuestionId}`,
    `技能：${MARKET_STATE_SKILL_VERSION}（子鼠）`
  ].join('\n')
}

function questionsSection(profile: MarketStateProfile, language: string): string {
  return profile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

function slicesSection(profile: MarketStateProfile): string {
  return profile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const recent = question.recentEvents === true ? '；只看最近 24 小时' : ''
      const family = question.family === undefined ? '' : `；切空家族：${question.family.zh}`
      return `- ${question.id}: ${metrics}${recent}${family}`
    })
    .join('\n')
}

function guideSection(): string {
  const text = analysisProfileTexts['01-market-state.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

/** 本能力 base.buildPrompt：档位题面、切片口径、领域导读与输出契约都来自本包与 briefing 公开入口。 */
export async function buildMarketStatePrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const profile = marketStateProfileForTriggerKey(input.run.triggerKey)
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const promptVersion = profile.id === marketStateWeeklyProfile.id
    ? MARKET_STATE_WEEKLY_PROMPT_VERSION
    : MARKET_STATE_PROMPT_VERSION
  return Object.freeze({
    profileId: profile.id,
    promptVersion,
    skillVersion: MARKET_STATE_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([MARKET_STATE_PROMPT_RULES]),
    sections: Object.freeze([
      Object.freeze({ id: 'guide', text: guideSection() }),
      Object.freeze({ id: 'profile', text: profileSection(profile) }),
      Object.freeze({ id: 'questions', text: questionsSection(profile, language) }),
      Object.freeze({ id: 'slices', text: slicesSection(profile) })
    ]),
    outputContract: JSON.stringify(analysisPromptSchemaExample(analysisOutputValidationPolicy)),
    readableNames: marketWatchReadableNames
  })
}

const ANALYSIS_OUTPUT_TOP_LEVEL_KEYS = [
  'conclusion', 'knownFacts', 'transmissionHypotheses', 'marketReaction', 'supportingEvidence', 'counterEvidence',
  'scenarios', 'directions', 'nextCatalysts', 'dataCaveats', 'evidenceRefs', 'divergences', 'sessionPlan'
] as const

const REQUIRED_OUTPUT_KEYS = ANALYSIS_OUTPUT_TOP_LEVEL_KEYS.filter(key => key !== 'divergences' && key !== 'sessionPlan')

const MARKET_STATE_INTERNAL_REASON_CODES: readonly string[] = Object.freeze([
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
    internalReasonCodes: MARKET_STATE_INTERNAL_REASON_CODES,
    probabilityCitation: probabilityCitationPolicy,
    contentChecks: [marketStateContentChecks],
    isMarketReactionFact: fact => isMarketReactionFact({ metric: fact.metric, freshness: fact.freshness ?? '' }),
    extraShapeChecks: [(record) => sessionPlanDefect(record)],
    divergencesShapeCheck: (value, maximumCollectionItems) => isAnalysisDivergenceBlock(value, maximumCollectionItems)
  }
}

/**
 * 本能力 base.validateOutput：平台形状/引用/脱敏/概率引用骨架 + 本能力内容判据（背离、触发腿）。
 * 其它能力的领域 contentChecks 由平台校验装配统一合并；这里不引别包。
 */
export async function validateMarketStateOutput(input: AnalysisValidateContext): Promise<AnalysisValidationVerdict> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const readableNames = mergeAnalysisModelVocabulary(marketWatchAnalysisVocabulary)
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

export { marketStateContentChecks }
