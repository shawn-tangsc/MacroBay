import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch
} from '@platform/ai/analysis-run/contracts/hooks'

import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  isScheduledSlotTriggerKey
} from '@capabilities/shared-contracts'
import { analysisProfileTexts } from '@capabilities/briefing/browser'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { marketOpenAnalysisVocabulary } from './analysisVocabulary'
import { analysisSessionPromptRules, sessionBriefForTriggerKey } from './sessionOpenContext'
import { sessionOpenProfile } from './sessionOpenProfile'

/**
 * market-open 第 3 批 base 钩子的最小 exemplar（matchTrigger / buildPrompt）。
 *
 * 只走能力内公开内容、已声明 dependsOn 的 briefing 公开入口与平台契约：导读正文取
 * `analysisProfileTexts['09-session-open.md']`，档位取 `sessionOpenProfile`，题面取其中的
 * `questions`（来自 `sessionOpenQuestions`），切片口径取每问的 metric 白名单 / 家族 / 24 小时窗。
 * 盘口常态与开盘时刻属于运行载荷（`afterChange.session`），由装配方注入，不放进能力题面。
 * 共享骨架、共享规则与通用输出契约由平台渲染层补齐；能力只交领域规则与领域契约扩展。
 */
type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

/**
 * 旧产品 system 中带领域名的规则原文（从切前 `messages.json` 逐行照抄，保持原拼接顺序）。
 *
 * 平台 `buildLegacySystemRules` 按旧位置把这些原文拼回；能力不改写、不删词，
 * 也不把通用规则复制进来。`analysisSessionPromptRules` 仅在开盘触发时追加在最后。
 */
export const MARKET_OPEN_PROMPT_SYSTEM_RULES = Object.freeze([
  '**权衡的形状是引用**：只要你在论证里用到舆情（说它支持或相反），就必须带上那条事实的 factRef／evidenceRef 句柄（例如 f22、e2）；只写「舆情偏空」「情绪偏谨慎」而点不到具体哪一条，不算权衡，整份输出会被拒绝。',
  '**marketReaction 只写「价格怎么反应」**：每条事实自带 `marketReactionEligible` 标记，只有标为 `true` 的事实能进这一块；标为 `false` 的一律不能进——哪怕它看起来就是最像行情的那条价格读数。标记已经按校验器同一条判据逐条算好，不要自己按 metric 或「它像不像价格」重新判。资金费率、持仓名义额与持仓变化、恐惧贪婪、ETF 净流、稳定币、日历发布——这些都不是行情反应，一律写进 knownFacts 或 supportingEvidence，写进 marketReaction 会被整份拒绝（2026-11-30 两次运行就是这么被拒的：把费率/持仓/情绪当成了行情）。',
  'nextCatalysts 每条若指向日历上某一场事件，必须写 calendarEventKey，且逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝。不指向具体某一场的催化剂不要写这个键——空着是允许的，编一个不是。',
  '输入里 metric 为「持仓与费率组合态」的事实，是按固定阈值给出的档位，不是因果判断：引用它时必须同时给出「持仓名义额」与「资金费率」两个数，不得只写档位名称，也不得把它当作结论的原因。持仓数据只代表 Binance USDT-M 永续单一交易所，禁止写成「全网」「全市场」；持仓下降 + 费率回落才是去杠杆，持仓上升 + 费率转负才是空头拥挤，两者不得混用。',
  '分析顺序必须是：先判断宏观经济日历事件及其实际值、前值、市场预期值的缺口，再判断外部市场反应，然后判断 BTC/ETH 反应，最后结合资金面、情绪、资金费率。conclusion.summary 必须先给出明确判断并写清机制，不得只罗列数据或把字段名当作结论。conclusion.direction 只能取这五个 key：bullish、bearish、range、undecided、mixed；界面会按读者语言取标签，正文里不要再写任何方向标记或段落标签。'
] as const)

export const marketOpenReadableNames: AnalysisReadableNames = Object.freeze({
  term: localizedZh(marketOpenAnalysisVocabulary.term),
  caveat: localizedZh(marketOpenAnalysisVocabulary.caveat)
})

export const MARKET_OPEN_PROMPT_VERSION = '09-session-open@1'
export const MARKET_OPEN_SKILL_VERSION = 'session-open-skill-v1'

/** 触发门闸：三场开盘精确键，或无模块的手动键（与产品 canonical 身份同一套判据）。 */
export function matchSessionOpenTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  const triggerKey = input.triggerKey.trim()
  const isOpen = isScheduledSlotTriggerKey(triggerKey)
    || ((triggerKey === 'manual.refresh' || triggerKey === 'manual.initial')
      && (input.moduleId === undefined || input.moduleId === null || input.moduleId === ''))
  if (!isOpen) return undefined
  return Object.freeze({
    capabilityId: 'market-open',
    analysisKind: 'market',
    analysisId: 'session-open',
    profileId: sessionOpenProfile.id
  })
}

function localizedQuestion(
  question: Readonly<{ zh: string; en: string }>,
  language: string
): string {
  return language === 'en-US' ? question.en : question.zh
}

function questionsSection(language: string): string {
  return sessionOpenProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 本档导读正文：唯一正文来源是 `analysis/profiles/09-session-open.md`，此处读 briefing 生成表。 */
function guideSection(): string {
  const text = analysisProfileTexts['09-session-open.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

/** 切片口径：每问带哪些读数、是否只看最近 24 小时、切空时点名的家族。 */
function slicesSection(): string {
  return sessionOpenProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const recent = question.recentEvents === true ? '；只看最近 24 小时' : ''
      const family = question.family === undefined ? '' : `；切空家族：${question.family.zh}`
      return `- ${question.id}: ${metrics}${recent}${family}`
    })
    .join('\n')
}

function profileSection(): string {
  return [
    `档位：${sessionOpenProfile.id}`,
    `四段顺序：${sessionOpenProfile.narrative.sections.map(section => section.key).join(' → ')}`,
    `建议问：${sessionOpenProfile.planQuestionId}；方向问：${sessionOpenProfile.chipQuestionId}；可选观点卡问：postCard（非 fatal，不带读数，不进四段正文）`,
    `技能：${MARKET_OPEN_SKILL_VERSION}（酉鸡：${MARKET_OPEN_ROOSTER_AGENT_ID}）`
  ].join('\n')
}

/**
 * 领域输出契约扩展（§4.1.15）：平台负责通用字段骨架与共享规则，能力只交盘口特有约束，
 * 不再整份复制 `analysisPromptSchemaExample`。
 */
export const MARKET_OPEN_OUTPUT_CONTRACT = [
  '领域扩展（定时盘口）：',
  '- sessionPlan 分两段 { avoid, suggested }，由第二轮补齐：第一轮可缺席，第二轮两段都必须有内容。',
  '- sessionPlan 两段只写具体动作与条件（不追 / 减半 / 分批 / 等确认再进），不写目标价、不写数字、百分比与价位；写了也照发，不改写、不拦截。',
  '- 不把「开盘」当事件：没有发布、没有新闻就不编事件反应；盘口常态只是待检验的先验，不是结论。',
  '- 可选 postCard：{ text: "<观点卡>" }；回答观点卡正文＝存在＝决定送观点池，回答「不送」或留空＝不送；只查形状（一个非空 text），不设字数/措辞门禁；六条高门槛同时满足才送、宁缺毋滥，何时送与写什么见技能与 postCard 问。'
].join('\n')

export async function buildSessionOpenPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const brief = sessionBriefForTriggerKey(input.run.triggerKey)
  const sections = [
    Object.freeze({ id: 'guide', text: guideSection() }),
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection() })
  ]
  return Object.freeze({
    profileId: sessionOpenProfile.id,
    promptVersion: MARKET_OPEN_PROMPT_VERSION,
    skillVersion: MARKET_OPEN_SKILL_VERSION,
    outputSchemaVersion: MARKET_ANALYSIS_CONTRACT_POLICY.outputSchemaVersion,
    systemRules: Object.freeze([
      ...MARKET_OPEN_PROMPT_SYSTEM_RULES,
      ...(brief === null ? [] : [analysisSessionPromptRules])
    ]),
    sections: Object.freeze(sections),
    outputContract: MARKET_OPEN_OUTPUT_CONTRACT,
    readableNames: marketOpenReadableNames
  })
}
