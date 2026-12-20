import type {
  AnalysisPromptSpec,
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

/**
 * 市场状态档的领域规则（§4.1.15 ①：共享骨架/共享规则归平台，领域规则退回能力 `systemRules`）。
 *
 * 这里放切前 prompt 里带领域名的旧领域规则原文（照搬、不改写、保持拼接顺序）：权衡引用、
 * 价格反应准入/覆盖率、日历事件键、背离解读与 `divergences` 表态块、分析顺序。
 * 不复制平台的共享输出规则与字段骨架。
 */
export const MARKET_STATE_PROMPT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**权衡的形状是引用**：只要你在论证里用到舆情（说它支持或相反），就必须带上那条事实的 factRef／evidenceRef 句柄（例如 f22、e2）；只写「舆情偏空」「情绪偏谨慎」而点不到具体哪一条，不算权衡，整份输出会被拒绝。',
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  '**覆盖率不足的价格事实可以引用，但必须说明**：一条事实若另带 `marketReactionCoverageIncomplete: true`，它那个窗口的数据有缺口、读数可能失真；引用它的那一段必须同时讲清这一点（缺的是哪一段、这个读数因此要打多少折扣），不许只贴一个数字算是交代。这是要求，不是某种句式。',
  'marketReaction 的 factIds 只能取自 `marketReactionEligible: true` 的事实；一条都没有时，marketReaction 必须为 []，不得改用其它 factRef 充当行情，也不得因为某条价格读数「看起来很关键」而破例——标为 false 的事实进这一块会被整份拒收。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  '输入里出现「需解读的背离组合」时，说明今天这条组合**为什么需要多看一眼**——当前只可能是「某条腿的读数贴在阈值上」这一类。**三对共用同一条持仓腿、判定区间互斥，不会出现几组一起成立**——所以别把几条组合写在一起当理由，那在当前阈值下永远为假。这类组合要在结论里用一句话说清为什么特殊，不要只罗列方向。',
  '输入里 metric 以「背离」开头的事实，是两条腿方向相反的**组合判断**，不是预测：引用它必须同时给出参与比较的两个读数与各自时刻，并写清哪一侧在向反方向走；不得只写「出现背离」，也不得在没有这类事实时自行推断背离。背离的阈值是固定常量，不得改写或推测其它阈值。',
  '顶层 `divergences` 是**可选**块：只有当你对某一对的判断与卡片不同、要明确表态时才写，每项 `{pairId, stance}`，`pairId` 只能是输入里 `divergence-<pairId>` 事实的 pairId 原文，`stance` 只能是 diverging 或 not-diverging。与输入事实相反会被整份拒绝（重写一次仍如此则本次分析失败）；**不写不算相反**，不要为了凑字段给没意见的对表态，也不要写输入里不存在的 pairId。',
  '分析顺序必须是：先判断宏观经济日历事件及其实际值、前值、市场预期值的缺口，再判断外部市场反应，然后判断 BTC/ETH 反应，最后结合资金面、情绪、资金费率。conclusion.summary 必须先给出明确判断并写清机制，不得只罗列数据或把字段名当作结论。conclusion.direction 只能取这五个 key：bullish、bearish、range、undecided、mixed；界面会按读者语言取标签，正文里不要再写任何方向标记或段落标签。'
])

/**
 * 输出契约的**领域扩展**：平台按 `analysisOutputShape` 渲染通用字段骨架，能力只补本档
 * 特有的字段与枚举约束（§4.1.15 ①），不再塞整份 schema 示例。
 */
export const MARKET_STATE_OUTPUT_CONTRACT_EXTENSION = JSON.stringify({
  scenarioAssets: ['BTC', 'ETH'],
  scenarioHorizons: analysisOutputValidationPolicy.scenarioHorizons,
  directionHorizons: analysisOutputValidationPolicy.directionHorizons,
  analysisDirectionKeys: analysisOutputValidationPolicy.analysisDirectionKeys,
  directionAdviceKeys: analysisOutputValidationPolicy.directionAdviceKeys,
  directionConfidences: analysisOutputValidationPolicy.directionConfidences,
  modelPredictionStatus: analysisOutputValidationPolicy.modelPredictionStatus,
  divergences: [
    {
      pairId: '<输入里 divergence-<pairId> 事实的 pairId 原文；整块可省略>',
      stance: 'diverging 或 not-diverging'
    }
  ]
})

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

/**
 * 本能力 base.buildPrompt：只交 profile 文本/profileId/版本、sections、领域 systemRules、
 * readableNames 与 outputSchemaVersion；共享骨架、共享规则与完整输出契约由平台渲染层补齐，
 * 这里只给 `outputContract` 的领域扩展（§4.1.15 ①）。
 */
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
    systemRules: MARKET_STATE_PROMPT_SYSTEM_RULES,
    sections: Object.freeze([
      Object.freeze({ id: 'guide', text: guideSection() }),
      Object.freeze({ id: 'profile', text: profileSection(profile) }),
      Object.freeze({ id: 'questions', text: questionsSection(profile, language) }),
      Object.freeze({ id: 'slices', text: slicesSection(profile) })
    ]),
    outputContract: MARKET_STATE_OUTPUT_CONTRACT_EXTENSION,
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
