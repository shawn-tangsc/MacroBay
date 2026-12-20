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
    `建议问：${sessionOpenProfile.planQuestionId}；方向问：${sessionOpenProfile.chipQuestionId}`,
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
  '- 不把「开盘」当事件：没有发布、没有新闻就不编事件反应；盘口常态只是待检验的先验，不是结论。'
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
    systemRules: Object.freeze(brief === null ? [] : [analysisSessionPromptRules]),
    sections: Object.freeze(sections),
    outputContract: MARKET_OPEN_OUTPUT_CONTRACT,
    readableNames: marketOpenReadableNames
  })
}
