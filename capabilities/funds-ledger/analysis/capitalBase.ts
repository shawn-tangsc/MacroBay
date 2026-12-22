/**
 * funds-ledger（未羊 · 资金账房）分析 base 钩子：`matchTrigger` / `buildPrompt`。
 *
 * 身份 `funds-ledger / market / capital`；`buildSnapshot` / `validateOutput` 由后续批次补齐。
 * 只用本包公开内容与平台契约，不 import 产品；题面与切片取自 `capitalProfile`。
 */
import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  analysisOutputValidationPolicy,
  MARKET_ANALYSIS_CONTRACT_POLICY
} from '@capabilities/shared-contracts'

import { FUNDS_LEDGER_GOAT_AGENT_ID } from '../agents/roles'
import { fundsLedgerAnalysisVocabulary } from './analysisVocabulary'
import { capitalProfile } from './capitalProfile'
import { fundsLedgerProfileTexts } from './profileTexts'
import { CAPITAL_SIGNAL_TRIGGER_PREFIX, ETF_FLOWS_SIGNAL_TRIGGER_PREFIX } from './capitalTriggerKeys'

type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

/** 资金面两档共用的读者词表（可读名 / 缺口词），供 prompts 与 hooks 槽位共用一份。 */
export const fundsLedgerReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(fundsLedgerAnalysisVocabulary.metric),
  subject: localizedZh(fundsLedgerAnalysisVocabulary.subject),
  term: localizedZh(fundsLedgerAnalysisVocabulary.term),
  caveat: localizedZh(fundsLedgerAnalysisVocabulary.caveat)
})

export const CAPITAL_PROMPT_VERSION = 'capital-v1'
export const CAPITAL_SKILL_VERSION = 'funds-skill-v1'

/**
 * 触发门闸：认领稳定币与 ETF 两个触发前缀，以及 `moduleId` 为 `capital` / `etf-flows`
 * 的手动/其他触发；不认新闻触发与其他能力。档位先给完整版 `capital`，平静日短版由各自路径换档。
 */
export function matchCapitalTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  const triggerKey = input.triggerKey.trim()
  if (input.analysisKind === 'news' || triggerKey.startsWith('news.')) return undefined
  const moduleId = input.moduleId
    ?? (triggerKey.startsWith('signal.') ? triggerKey.split('.')[1] : undefined)
  const moduleMatches = moduleId === 'capital' || moduleId === 'etf-flows'
  const prefixMatches = triggerKey.startsWith(CAPITAL_SIGNAL_TRIGGER_PREFIX)
    || triggerKey.startsWith(ETF_FLOWS_SIGNAL_TRIGGER_PREFIX)
  if (!moduleMatches && !prefixMatches) return undefined
  return Object.freeze({
    capabilityId: 'funds-ledger',
    analysisKind: 'market',
    analysisId: 'capital',
    profileId: capitalProfile.id,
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
  return capitalProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 切片口径：每问带哪些读数、切空时点名的家族。 */
function slicesSection(language: string): string {
  return capitalProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const family = question.family === undefined
        ? ''
        : `；切空家族：${language === 'en-US' ? question.family.en : question.family.zh}`
      return `- ${question.id}: ${metrics}${family}`
    })
    .join('\n')
}

function profileSection(): string {
  return [
    `档位：${capitalProfile.id}`,
    `四段顺序：${capitalProfile.narrative.sections.map(section => section.key).join(' → ')}`,
    `建议问：${capitalProfile.planQuestionId}；方向问：${capitalProfile.chipQuestionId}`,
    `技能：${CAPITAL_SKILL_VERSION}（未羊：${FUNDS_LEDGER_GOAT_AGENT_ID}）`
  ].join('\n')
}

/**
 * 切前旧 system 的领域规则原文（§4.1.15）：以下 7 段**逐字照搬** golden
 * `capital.messages.json` 旧 system 第 62/71/74/75/76/77/78 行，不改写、不删词、
 * 保持原拼接顺序；平台 `buildLegacySystemRules` 按旧槽位原文放回各自位置
 * （覆盖率/ factIds 等通用规则由平台 OLD_GENERIC_RULES 提供，不在能力里重复）。
 */
const CAPITAL_FACT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**权衡的形状是引用**：只要你在论证里用到舆情（说它支持或相反），就必须带上那条事实的 factRef／evidenceRef 句柄（例如 f22、e2）；只写「舆情偏空」「情绪偏谨慎」而点不到具体哪一条，不算权衡，整份输出会被拒绝。',
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  '输入里出现「需解读的背离组合」时，说明今天这条组合**为什么需要多看一眼**——当前只可能是「某条腿的读数贴在阈值上」这一类。**三对共用同一条持仓腿、判定区间互斥，不会出现几组一起成立**——所以别把几条组合写在一起当理由，那在当前阈值下永远为假。这类组合要在结论里用一句话说清为什么特殊，不要只罗列方向。',
  '输入里 metric 以「背离」开头的事实，是两条腿方向相反的**组合判断**，不是预测：引用它必须同时给出参与比较的两个读数与各自时刻，并写清哪一侧在向反方向走；不得只写「出现背离」，也不得在没有这类事实时自行推断背离。背离的阈值是固定常量，不得改写或推测其它阈值。',
  '顶层 `divergences` 是**可选**块：只有当你对某一对的判断与卡片不同、要明确表态时才写，每项 `{pairId, stance}`，`pairId` 只能是输入里 `divergence-<pairId>` 事实的 pairId 原文，`stance` 只能是 diverging 或 not-diverging。与输入事实相反会被整份拒绝（重写一次仍如此则本次分析失败）；**不写不算相反**，不要为了凑字段给没意见的对表态，也不要写输入里不存在的 pairId。',
  '分析顺序必须是：先判断宏观经济日历事件及其实际值、前值、市场预期值的缺口，再判断外部市场反应，然后判断 BTC/ETH 反应，最后结合资金面、情绪、资金费率。conclusion.summary 必须先给出明确判断并写清机制，不得只罗列数据或把字段名当作结论。conclusion.direction 只能取这五个 key：bullish、bearish、range、undecided、mixed；界面会按读者语言取标签，正文里不要再写任何方向标记或段落标签。'
])

/**
 * 输出契约的**领域扩展**（§4.1.15）：平台按 `analysisOutputShape` 渲染通用字段骨架，
 * 能力只补本档特有的标的/枚举约束与可选 `divergences` 块，不再塞整份 schema 示例。
 */
export const CAPITAL_OUTPUT_CONTRACT = JSON.stringify({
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

/** 导读正文：资金面 / ETF 净流两篇共用本包 `.md` 正文（生成常量，零 IO）。 */
function guideFileFor(input: AnalysisRunContext): keyof typeof fundsLedgerProfileTexts {
  const triggerKey = input.run.triggerKey ?? ''
  if (input.run.moduleId === 'etf-flows' || triggerKey.startsWith(ETF_FLOWS_SIGNAL_TRIGGER_PREFIX)) {
    return '05-etf-flows.md'
  }
  return '04-capital.md'
}

function guideSection(input: AnalysisRunContext): string {
  const text = fundsLedgerProfileTexts[guideFileFor(input)]
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

/**
 * 本能力 base.buildPrompt：只交 profile 文本/profileId/版本、sections、领域 systemRules、
 * readableNames 与 outputSchemaVersion；共享骨架、共享规则与完整输出契约由平台渲染层补齐，
 * 这里只给 `outputContract` 的领域扩展（§4.1.15 ①）。
 */
export async function buildCapitalPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const sections = [
    Object.freeze({ id: 'guide', text: guideSection(input) }),
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection(language) })
  ]
  return Object.freeze({
    profileId: capitalProfile.id,
    promptVersion: CAPITAL_PROMPT_VERSION,
    skillVersion: CAPITAL_SKILL_VERSION,
    outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,
    systemRules: CAPITAL_FACT_SYSTEM_RULES,
    sections: Object.freeze(sections),
    outputContract: CAPITAL_OUTPUT_CONTRACT,
    readableNames: fundsLedgerReadableNames
  })
}
