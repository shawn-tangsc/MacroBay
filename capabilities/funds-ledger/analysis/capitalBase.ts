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

/** 资金面的领域规则（三步分析方式与窗口口径）；与 `capitalQuestions` 同源同义。 */
const capitalRulesZh =
  '资金面分析固定三步，顺序不许跳：'
  + '① 流向：稳定币与 ETF 两条腿分开说，各带美元金额与自己的数据日，不合成一条总资金流；'
  + '某条腿没读到就写这条腿没拿到，不许用另一条腿替代。'
  + '② 持续性：单日不算趋势，1 日变化只做脚注；稳定币看 7 日与 30 日，ETF 看 3 日、5 日与 20 日；'
  + '长窗口与当日同向才叫持续，长窗口没跟上写一次性，两个窗口方向相反写来回摆；'
  + '每个窗口带自己的数据日，缺窗口写缺口，不许拿更短的窗口顶替'
  + '（1 日不许顶 7 日，3 日不许顶 5 日，5 日不许顶 20 日）。'
  + '③ 背离：有价格读数就必须判，同向一句带过，背离单独说清是哪条读数与价格反向；'
  + '已经给出的背离判定直接引用，不自己再算；没有价格读数就写这次没有背离判定。'
  + '最后动作只追到上面三步的读数，不写点位、不写仓位百分比；不预测价格。'

const capitalRulesEn =
  'Funds analysis is three fixed steps, in order: '
  + '1. Flows: state the stablecoin leg and the ETF leg separately, each with USD amounts and its own data date; never merge them into one total flow. '
  + 'When one leg was not read, say so for that leg and never stand in with the other leg. '
  + '2. Persistence: one day is never a trend; the one-day move is a footnote. '
  + 'The stablecoin windows are 7- and 30-day, the ETF windows are 3-, 5- and 20-day. '
  + 'Persistent means a long window points the same way as the latest day; when it does not, say one-off; opposite directions mean swinging back and forth. '
  + 'Every window carries its own data date; a missing window is a gap, and a shorter window never stands in for a longer one '
  + '(one day cannot stand in for seven, three days for five, five days for twenty). '
  + '3. Divergence: whenever a price reading is given, judge it; agreement gets one sentence, a divergence is stated on its own naming which reading runs against price. '
  + 'Quote a divergence verdict already given instead of recomputing it; with no price reading, say there is no divergence verdict this run. '
  + 'The final action must trace only to those three steps: no price levels and no position percentages; no price forecast.'

function rulesFor(language: string): string {
  return language === 'en-US' ? capitalRulesEn : capitalRulesZh
}

/**
 * 资金面也会碰到的事实类规则（§4.1.15 领域规则）：价格反应准入、覆盖率说明、背离解读与
 * `divergences` 表态块。以下 6 段**逐字照搬**切前 golden `capital.messages.json` 的旧领域
 * 规则（旧 system 第 71/72/73、75/76/77 行），不改写、不删词、保持原拼接顺序，为 S2 对拍准备。
 */
const CAPITAL_FACT_SYSTEM_RULES: readonly string[] = Object.freeze([
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  '**覆盖率不足的价格事实可以引用，但必须说明**：一条事实若另带 `marketReactionCoverageIncomplete: true`，它那个窗口的数据有缺口、读数可能失真；引用它的那一段必须同时讲清这一点（缺的是哪一段、这个读数因此要打多少折扣），不许只贴一个数字算是交代。这是要求，不是某种句式。',
  'marketReaction 的 factIds 只能取自 `marketReactionEligible: true` 的事实；一条都没有时，marketReaction 必须为 []，不得改用其它 factRef 充当行情，也不得因为某条价格读数「看起来很关键」而破例——标为 false 的事实进这一块会被整份拒收。',
  '输入里出现「需解读的背离组合」时，说明今天这条组合**为什么需要多看一眼**——当前只可能是「某条腿的读数贴在阈值上」这一类。**三对共用同一条持仓腿、判定区间互斥，不会出现几组一起成立**——所以别把几条组合写在一起当理由，那在当前阈值下永远为假。这类组合要在结论里用一句话说清为什么特殊，不要只罗列方向。',
  '输入里 metric 以「背离」开头的事实，是两条腿方向相反的**组合判断**，不是预测：引用它必须同时给出参与比较的两个读数与各自时刻，并写清哪一侧在向反方向走；不得只写「出现背离」，也不得在没有这类事实时自行推断背离。背离的阈值是固定常量，不得改写或推测其它阈值。',
  '顶层 `divergences` 是**可选**块：只有当你对某一对的判断与卡片不同、要明确表态时才写，每项 `{pairId, stance}`，`pairId` 只能是输入里 `divergence-<pairId>` 事实的 pairId 原文，`stance` 只能是 diverging 或 not-diverging。与输入事实相反会被整份拒绝（重写一次仍如此则本次分析失败）；**不写不算相反**，不要为了凑字段给没意见的对表态，也不要写输入里不存在的 pairId。'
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
    systemRules: Object.freeze([rulesFor(language), ...CAPITAL_FACT_SYSTEM_RULES]),
    sections: Object.freeze(sections),
    outputContract: CAPITAL_OUTPUT_CONTRACT,
    readableNames: fundsLedgerReadableNames
  })
}
