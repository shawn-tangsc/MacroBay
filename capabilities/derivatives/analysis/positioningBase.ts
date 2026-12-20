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
 * 四段顺序），profile 正文取 briefing 生成表里的 `06-positioning.md`（唯一正文来源仍是
 * `capabilities/derivatives/analysis/profiles/06-positioning.md`，此处只按公开入口读常量，
 * 不抄第二份）。共享规则/消息外壳/输出契约骨架由平台渲染层拼；能力只给 profile 文本、
 * 题面切片、领域 systemRules 与领域 outputContract 扩展（§4.1.15）。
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

/**
 * 持仓与费率的领域规则（§4.1.15：带领域词的规则退回能力 systemRules，平台只留共享骨架/规则）。
 * 文本与产品旧提示词里的组合态规则同字，不改判据。
 */
export const POSITIONING_PROMPT_RULES = '输入里 metric 为「持仓与费率组合态」的事实，是按固定阈值给出的档位，不是因果判断：引用它时必须同时给出「持仓名义额」与「资金费率」两个数，不得只写档位名称，也不得把它当作结论的原因。持仓数据只代表 Binance USDT-M 永续单一交易所，禁止写成「全网」「全市场」；持仓下降 + 费率回落才是去杠杆，持仓上升 + 费率转负才是空头拥挤，两者不得混用。'

/**
 * 本档的完整 systemRules（§4.1.15 ①：带领域词的规则退回能力 `systemRules`）。
 *
 * 从切前 golden `messages.json` 的 system 段逐行对出**带领域词**（BTC/ETH/持仓/费率/背离/
 * 政策/舆情/日历）的旧规则，共 8 段原文照搬、不改写、不删词、保持原拼接顺序：
 * 旧 system 第 62、71、74、75、76、77、78、79 行。不含领域词的第 72/73 行（marketReaction 的
 * 覆盖率与句柄）及共享骨架/通用规则仍归平台渲染层，不在这里重复。
 */
export const POSITIONING_PROMPT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**权衡的形状是引用**：只要你在论证里用到舆情（说它支持或相反），就必须带上那条事实的 factRef／evidenceRef 句柄（例如 f22、e2）；只写「舆情偏空」「情绪偏谨慎」而点不到具体哪一条，不算权衡，整份输出会被拒绝。',
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  POSITIONING_PROMPT_RULES,
  '输入里出现「需解读的背离组合」时，说明今天这条组合**为什么需要多看一眼**——当前只可能是「某条腿的读数贴在阈值上」这一类。**三对共用同一条持仓腿、判定区间互斥，不会出现几组一起成立**——所以别把几条组合写在一起当理由，那在当前阈值下永远为假。这类组合要在结论里用一句话说清为什么特殊，不要只罗列方向。',
  '输入里 metric 以「背离」开头的事实，是两条腿方向相反的**组合判断**，不是预测：引用它必须同时给出参与比较的两个读数与各自时刻，并写清哪一侧在向反方向走；不得只写「出现背离」，也不得在没有这类事实时自行推断背离。背离的阈值是固定常量，不得改写或推测其它阈值。',
  '顶层 `divergences` 是**可选**块：只有当你对某一对的判断与卡片不同、要明确表态时才写，每项 `{pairId, stance}`，`pairId` 只能是输入里 `divergence-<pairId>` 事实的 pairId 原文，`stance` 只能是 diverging 或 not-diverging。与输入事实相反会被整份拒绝（重写一次仍如此则本次分析失败）；**不写不算相反**，不要为了凑字段给没意见的对表态，也不要写输入里不存在的 pairId。',
  '分析顺序必须是：先判断宏观经济日历事件及其实际值、前值、市场预期值的缺口，再判断外部市场反应，然后判断 BTC/ETH 反应，最后结合资金面、情绪、资金费率。conclusion.summary 必须先给出明确判断并写清机制，不得只罗列数据或把字段名当作结论。conclusion.direction 只能取这五个 key：bullish、bearish、range、undecided、mixed；界面会按读者语言取标签，正文里不要再写任何方向标记或段落标签。'
])

/**
 * 领域输出契约扩展（§4.1.15）：只交本档特有的约束，不复制平台通用 schema 骨架。
 */
export const POSITIONING_OUTPUT_CONTRACT = [
  '领域扩展（持仓与费率）：',
  '- positioning-state 只作档位说明，引用时必须同时给出 open-interest-notional-usd 与 funding-rate-percent，不得当作结论的因果，也不得把持仓来源写成「全网」「全市场」；BTC、ETH 各自陈述，不合并、不取平均。',
  '- 可选 divergences：仅当你对某对背离的判断与卡片不同时写，每项 { pairId, stance }；pairId 只能是输入 divergence-<pairId> 事实的 pairId 原文，stance 只能是 diverging 或 not-diverging；不写不算相反。'
].join('\n')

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
    systemRules: POSITIONING_PROMPT_SYSTEM_RULES,
    sections: Object.freeze(sections),
    outputContract: POSITIONING_OUTPUT_CONTRACT,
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
