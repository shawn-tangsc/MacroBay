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

/**
 * 旧产品 system 中带领域名的规则原文（§4.1.15 ①）：逐字照搬切前 golden `messages.json`
 * 的 system 行（1 起算的第 62、71、74、75、76、77、78、79 行），不改写、不删词、保持原拼接
 * 顺序。平台 `buildLegacySystemRules` 按旧位置把这些原文拼回；共享骨架/通用规则仍归平台。
 */
export const MACRO_RESEARCH_PROMPT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**权衡的形状是引用**：只要你在论证里用到舆情（说它支持或相反），就必须带上那条事实的 factRef／evidenceRef 句柄（例如 f22、e2）；只写「舆情偏空」「情绪偏谨慎」而点不到具体哪一条，不算权衡，整份输出会被拒绝。',
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  '输入里有「政策与市场定价」事实：概率是预测市场盘口，不是官方预期。引用概率时必须同时写「市场定价」和截至时刻（该事实的 observedAt，格式 YYYY-MM-DD HH:mm UTC），例如「市场定价 X%，截至 YYYY-MM-DD HH:mm UTC」（X 换成输入里那条事实的值，不要照抄这里的占位符）；正文里的概率写**约数**：输入 X%（可能带小数）写「约 round(X)%」，或直接写取整后的整数；更精确的值留在记录里，不在正文重复；不得换档或编造（不足一档的差距也不许写成别的档位）；概率写成**水平值**，不要和变化量混在一句里（水平值不带正负号，变化量单独一句写清楚「较上一日 +3 个百分点」）；水平值写整百分点的约数，变化量只在快照给了这条变化时写，没有就写「24 小时变化尚未可得」，不要自己算。每提到一个不同会议的概率，就要各自写出那条概率自己的截至时刻——两个会议只写一个时刻、或把一个人说的时刻套到另一个概率上，都算不合规；不得写成「官方预期」，也不得与联邦基金期货混称。政策目标区间、SEP 中位数这类读数不是概率，照常写数值即可，不要给它们补「市场定价」或截至时刻。正文里的**数值必须带符号**：收益、变化、净流入这类有方向的数写「-2.92%」，不要写「下跌 2.92%」——方向用句子说，数字本身仍带号，读者与校验器都按同一个数读它；数字要么写**完整小数**，要么**四舍五入到整数**，不许截断（输入 X.YZ 时不要只留一位小数）；不要照抄本提示词里的任何示例数字，示例里的数都不是本次数据。',
  '输入里的 SEP 中位数事实属于最近一次发布预测材料的会议：引用时必须写明该会议日期（observedAt 的日期），例如「SEP 中位 4.1%（YYYY-MM-DD 那场）」，不得当作当前委员会共识或下一次会议的预测。',
  '输入里有政策路径事实时，conclusion.macro 必须以「政策与市场定价：」开头写一段，逐项给出下次会议日期、概率与档位、24 小时变化、政策目标区间、SEP 中位与会议日、上次票型；**至少要写出一条概率**——整段回避概率、只写目标区间和会议日，会被判为不合规；缺失的项写明缺口，不得用「政策不确定」「政策中性」带过。',
  '概率的 24 小时变化缺失时，写「24 小时变化尚未可得」，不得写 0 或省略成没有变化。',
  '分析顺序必须是：先判断宏观经济日历事件及其实际值、前值、市场预期值的缺口，再判断外部市场反应，然后判断 BTC/ETH 反应，最后结合资金面、情绪、资金费率。conclusion.summary 必须先给出明确判断并写清机制，不得只罗列数据或把字段名当作结论。conclusion.direction 只能取这五个 key：bullish、bearish、range、undecided、mixed；界面会按读者语言取标签，正文里不要再写任何方向标记或段落标签。'
])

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
    systemRules: MACRO_RESEARCH_PROMPT_SYSTEM_RULES,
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
