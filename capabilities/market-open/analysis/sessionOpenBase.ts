import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'

import {
  analysisOutputValidationPolicy,
  isScheduledSlotTriggerKey
} from '@capabilities/shared-contracts'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { marketOpenAnalysisVocabulary } from './analysisVocabulary'
import { analysisSessionPromptRules, sessionBriefForTriggerKey } from './sessionOpenContext'
import { sessionOpenProfile } from './sessionOpenProfile'
import { slotCatchUpOf } from './slotCatchUp'

/**
 * market-open 第 3 批 base 钩子的最小 exemplar（matchTrigger / buildPrompt）。
 *
 * 只走能力内公开内容与平台契约：档位取 `sessionOpenProfile`，题面取其中的 `questions`
 * （来自 `sessionOpenQuestions`），切片口径取每问的 metric 白名单 / 家族 / 24 小时窗，
 * 盘口常态取 `analysisSessionContext`，开盘时刻与迟到补跑取 `slotCatchUpOf`。
 * 快照组装与输出校验分别由平台框架接五个读数能力公开读口后补上（见 hooks.ts）。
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

/** 盘口常态块：只在这次确实服务某个开盘时出现；算不出开盘时刻就明说，不写成准时。 */
function sessionSection(input: AnalysisRunContext): string | undefined {
  const brief = sessionBriefForTriggerKey(input.run.triggerKey)
  if (brief === null) return undefined
  const catchUp = slotCatchUpOf(input.run.triggerKey, input.run.queuedAt, input.timeZone)
  const openLine = catchUp === undefined
    ? '本次服务开盘：开盘时刻算不出（不写成准时）'
    : `本次服务开盘：${catchUp.slotOpenAt}；迟到补跑：${catchUp.slotDelayed ? '是' : '否'}`
  return [
    `场次：${brief.label}（${brief.slot}，本机开盘 ${brief.localTime}）`,
    openLine,
    `流动性：${brief.liquidity}；典型波动：${brief.typicalVolatility}`,
    `主导变量：${brief.dominantDrivers.join('、')}`,
    `典型交易方式：${brief.typicalTradingStyle}`,
    `盘口检查点：\n- ${brief.checkpoints.join('\n- ')}`
  ].join('\n')
}

export async function buildSessionOpenPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const session = sessionSection(input)
  const sections = [
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection() }),
    ...(session === undefined ? [] : [Object.freeze({ id: 'session', text: session })])
  ]
  return Object.freeze({
    profileId: sessionOpenProfile.id,
    promptVersion: MARKET_OPEN_PROMPT_VERSION,
    skillVersion: MARKET_OPEN_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([analysisSessionPromptRules]),
    sections: Object.freeze(sections),
    outputContract: JSON.stringify(analysisPromptSchemaExample(analysisOutputValidationPolicy)),
    readableNames: marketOpenReadableNames
  })
}
