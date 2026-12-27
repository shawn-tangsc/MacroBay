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
import { positioningNarrativeSectionLabels, positioningProfile } from './positioningProfile'
import { analysisPostCardDefect, withoutEmptyAnalysisPostCard } from './analysisPostCard'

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

/** 与 briefing 分析导读表 `analysisProfilesByModuleId` 的 06-positioning@2 同字。 */
export const POSITIONING_PROMPT_VERSION = '06-positioning@2'
/** 与产品 `agentSkills` 的 `positioning-skill-v2` 同字。 */
export const POSITIONING_SKILL_VERSION = 'positioning-skill-v2'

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
  const labels = positioningProfile.narrative.labels
  const sections = positioningProfile.narrative.sections
  const sectionText = sections.map(section => section.key).join(' → ')
  const labelText = sections
    .map(section => positioningNarrativeSectionLabels['zh-CN'][section.key as keyof typeof positioningNarrativeSectionLabels['zh-CN']] ?? section.key)
    .join(' / ')
  return [
    `档位：${positioningProfile.id}`,
    `展示段：${sectionText}`,
    `展示段标题（zh-CN）：${labelText}（labels=${labels}）`,
    '三问：reasoning（仓位在说什么，内部）→ invalidation（最近的风险在哪，内部）→ report（写给客户的一段话，唯一展示）；前两问不进出口。',
    '另有一问可选 postCard（观点卡，非骨架，不进展示段）：回答观点卡正文＝决定送进观点池；回答「不送」或留空＝不送；只有六条高门槛同时满足才另写一张卡，不复述整篇 report。',
    '没有方向问、没有「建议 / 避免」两行动作问：仓位状态由代码按持仓 24 小时变化 × 价格 24 小时收益算。',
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
 * 2026-12-24 新输出口径：建议优先、只用动作句；仓位状态五档闭集由代码算；不判资金面 / 宏观 / 情绪。
 */
export const POSITIONING_PROMPT_RULES = '这是一个持仓与费率（杠杆面）的判断，不是行情方向判断：先在后台想清楚三问——reasoning（仓位在说什么：BTC/ETH 各在哪一档、这次快照里真正有信息量的是哪条事实，其余读数只当背景）、invalidation（最近的风险在哪：先出事的位置/时点/距离，什么情况说明判断错了）、report（写给客户的一段话，唯一展示）。只把 report 写成一段连续的话：第一句给判断和该做什么，只用风险管理动作句（别追多 / 别追空 / 降杠杆 / 收紧止损 / 别接飞刀 / 等 OI 转减 / 等被清完），不写行情方向词（看多 / 看空 / 震荡 / 偏多 / 偏空），不写目标价、点位预测、收益或胜率承诺；只引 2–3 个真正支撑结论的读数，风平浪静时一句话就够，不套小标题、不规定条数、不每个资产凑三条。仓位状态只取五档闭集：new-long 新多 / short-covering 空头回补 / new-short 新空 / long-flushed 多头被清 / unclear 判不出（缺哪条腿就写哪条）；它是代码按持仓 24 小时变化乘以价格 24 小时收益算出的，不要自行编造。引用强平带时只能写「估算 · 非交易所强平数据」，不得写成已发生的交易所强平；范围只写币安 USDT-M 永续（单所）、BTC/ETH，不写「全网」「全市场」。可选观点卡 postCard：只有六条高门槛同时满足才另写一张卡，否则答「不送」；不复述整篇 report，写什么见技能。'

/**
 * 本档的完整 systemRules（§4.1.15 ①：带领域词的规则退回能力 `systemRules`）。
 *
 * 2026-12-24 按新输出口径重写（建议 → 依据 → 要盯的三件事 → 什么情况下改口）；
 * 平台通用骨架与不含领域词的规则仍归共用渲染层，不在这里重复。
 * 这里只写行为约束，不做词表 / 正则闸门——代码只查结构。
 */
export const POSITIONING_PROMPT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  POSITIONING_PROMPT_RULES,
  '**三问先想清楚，只交一段**：reasoning（仓位在说什么，内部）与 invalidation（最近的风险在哪，内部）只作判断、不进出口；report 是写给客户的一段话，也是页面与推送唯一展示的正文。前两问照实写清（供复盘），但不要把小标题、条数、资产各三条的格式带进 report。',
  '**report 的写法**：第一句给判断和该做什么（哪边拥挤、风险在哪边、有单怎么做、空仓等什么）；只引 2–3 个真正支撑结论的读数并带解读（例：「24h 持仓 +4% 而价格只涨 0.5%——是杠杆在推，不是现货」）；风平浪静时一句话就够，不凑段、不凑条；口径与免责不进出口，提到强平带时标一次「估算 · 非交易所强平数据」；缺数据只在影响判断时一句带过。',
  '**依据是仓位状态 + 数**：先说五档状态之一，再说支撑它的数；四象限读法是价涨且持仓增＝新多、价涨且持仓减＝空头回补、价跌且持仓增＝新空、价跌且持仓减＝多头被清。两个资产不在同一象限就分写，不许取平均；缺一条腿就写缺哪条，不落「未定」、不拿另一条腿顶。',
  '**费率看符号与松紧**：正费率＝多头付钱给空头，负费率＝空头付钱给多头；费率值必须带符号、按给到的原样精度写（0.000178% 不许写成 0% 或 0.00%）。松紧只说定性的「偏紧 / 偏松 / 接近拥挤」，相对它自己最近的几个结算点，不写外部常见水平。',
  '**精度与谁在加**：每个数按给到的原样精度写——持仓名义额、24 小时变化、24 小时价格收益、三条多空比都照抄给到的位数，不凑整、不补 0、不把三条平均成一个数。说「谁在加」时只许用大户持仓比（topPositions），大户账户比与全市场账户比只在方向与大户持仓比相反时并列，否则不提。',
  '**改口条件可核对**：必要时在 report 里带一条可核对的条件——哪个读数、越过哪条阈值 / 线、往哪边、什么时候作数；条件里的读数键与阈值方向必须与前面引用的一致。不写「建议：…」「避免：…」两行模板，不写点位预测、收益承诺。',
  '**强平带是估算**：只能写「估算 · 非交易所强平数据」；不得把估算写成「已发生强平 X 亿」。不读读者账户、不算「你自己的强平价」；不判资金面（未羊）、宏观（丑牛）、情绪（寅虎）。',
  '输入里 metric 以「背离」开头的事实，是两条腿方向相反的**组合判断**，不是预测：引用它必须同时给出参与比较的两个读数与各自时刻，并写清哪一侧在向反方向走；不得只写「出现背离」，也不得在没有这类事实时自行推断背离。背离的阈值是固定常量，不得改写或推测其它阈值。',
  '顶层 `divergences` 是**可选**块：只有当你对某一对的判断与卡片不同、要明确表态时才写，每项 `{pairId, stance}`，`pairId` 只能是输入里 `divergence-<pairId>` 事实的 pairId 原文，`stance` 只能是 diverging 或 not-diverging。与输入事实相反会被整份拒绝（重写一次仍如此则本次分析失败）；**不写不算相反**，不要为了凑字段给没意见的对表态，也不要写输入里不存在的 pairId。'
])

/**
 * 领域输出契约扩展（§4.1.15）：只交本档特有的约束，不复制平台通用 schema 骨架。
 */
export const POSITIONING_OUTPUT_CONTRACT = [
  '领域扩展（持仓与费率）：',
  '- 三问单段：reasoning（仓位在说什么，内部）与 invalidation（最近的风险在哪，内部）只作判断；report 是唯一展示的一段连续的话。不套四段小标题、不规定条数、不每个资产凑三条；第一句给判断和该做什么，只用风险管理动作句（别追多 / 别追空 / 降杠杆 / 收紧止损 / 别接飞刀 / 等 OI 转减），不写行情方向词（看多 / 看空 / 震荡 / 偏多 / 偏空），不写目标价、点位预测、收益或胜率承诺。',
  '- 仓位状态用五档闭集：new-long 新多 / short-covering 空头回补 / new-short 新空 / long-flushed 多头被清 / unclear 判不出（缺哪条腿写哪条）；由代码按 open-interest-change-24h-pct × price-return-24h 算，不要自行编造，也不落 undecided。',
  '- 读数按给到的原样精度写；费率必须带符号与量级（0.000178% 不许写成 0%）；三条多空比各写各的、不平均，说「谁在加」只用大户持仓比。只引 2–3 个真正支撑结论的读数并带解读。',
  '- 强平带是估算：正文提到时写一次「估算 · 非交易所强平数据」，不得写成已发生的交易所强平。范围只写币安 USDT-M 永续（单所）、BTC/ETH，不写「全网」「全市场」。',
  '- 风平浪静时一句话就够；缺数据只在影响判断时一句带过；改口条件可核对（读数键 + 阈值 + 方向），不写「建议：…」「避免：…」两行模板。',
  '- 不判资金面 / 宏观 / 情绪；不读账户、不算个人强平价。',
  '- 可选 divergences：仅当你对某对背离的判断与卡片不同时写，每项 { pairId, stance }；pairId 只能是输入 divergence-<pairId> 事实的 pairId 原文，stance 只能是 diverging 或 not-diverging；不写不算相反。',
  '- 可选 postCard：{ text: "<观点卡>" }；存在=你决定把这次分析送进观点池，缺席或空=不送。只查形状（一个非空 text），不设字数/措辞门禁；宁缺毋滥，六条同时满足才送（明确判断+期限/催化/关键位、2–4 个可核读数带截至时刻与出处、失效条件/什么算看错、影响面至少 BTC/ETH 或美股/宏观级或正在发生具体大风险/大机会、与上次比有变化/新催化/反常识、读者今天可能因此动钱/防亏/改判断），例行/无方向/无失效/只复述读数/单币小币/同判断无变化不送；另写一张卡，不复述整篇 report；写什么见技能。'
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
    topLevelKeys: [...ANALYSIS_OUTPUT_TOP_LEVEL_KEYS, 'postCard'],
    requiredOutputKeys: REQUIRED_OUTPUT_KEYS,
    // 戌狗没有方向题：direction 与顶层 directions 可省（若仍出现，五词闭集与完整形状照查）。
    directionRequired: positioningProfile.chipQuestionId !== undefined,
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
    extraShapeChecks: [record => sessionPlanDefect(record), record => analysisPostCardDefect(record.postCard)],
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
    JSON.stringify(withoutEmptyAnalysisPostCard(input.output)),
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
