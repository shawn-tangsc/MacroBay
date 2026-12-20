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
import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { analysisPromptSchemaExample, analysisProseDirective } from '@platform/ai/analysis-run/prompt/outputLanguage'

import { FUNDS_LEDGER_GOAT_AGENT_ID } from '../agents/roles'
import { fundsLedgerAnalysisVocabulary } from './analysisVocabulary'
import { capitalProfile } from './capitalProfile'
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

/** 提示词材料：档位 / 题面 / 切片 / 领域规则，外加输出契约与可读名表。 */
export async function buildCapitalPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const sections = [
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection(language) }),
    Object.freeze({ id: 'rules', text: rulesFor(language) })
  ]
  return Object.freeze({
    profileId: capitalProfile.id,
    promptVersion: CAPITAL_PROMPT_VERSION,
    skillVersion: CAPITAL_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([analysisProseDirective(language)]),
    sections: Object.freeze(sections),
    outputContract: JSON.stringify(analysisPromptSchemaExample(analysisOutputValidationPolicy)),
    readableNames: fundsLedgerReadableNames
  })
}
