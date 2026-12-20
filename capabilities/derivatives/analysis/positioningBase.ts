import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisPromptSchemaExample } from '@platform/ai/analysis-run/prompt/outputLanguage'

import { analysisOutputValidationPolicy } from '@capabilities/shared-contracts'
import { analysisProfileTexts } from '@capabilities/briefing/browser'

import { DERIVATIVES_DOG_AGENT_ID } from '../agents/roles'
import { derivativesAnalysisVocabulary } from './analysisVocabulary'
import { positioningProfile } from './positioningProfile'

/**
 * derivatives 第 3 批 base 钩子的已实现部分（matchTrigger / buildPrompt）。
 *
 * 只走能力内公开内容与平台契约：档位取 `positioningProfile`（六问题面、切片白名单、
 * 四段顺序），导读正文取 briefing 生成表里的 `06-positioning.md`（唯一正文来源仍是
 * `capabilities/derivatives/analysis/profiles/06-positioning.md`，此处只按公开入口读常量，
 * 不抄第二份）。共享规则/消息外壳由平台骨架拼，能力只给材料。
 *
 * `buildSnapshot` 与 `validateOutput` 尚未在本文件交付：
 * - `buildSnapshot` 按架构裁定 §4.1.14 ①（C）由能力自引本能力 + dependsOn 公开入口组装，
 *   还需要 `configureDerivativesRuntime` 注入读口运行时与 dependsOn 声明；
 * - `validateOutput` 等平台给出可复用的校验配置/骨架入口（输出键表、领域内容项装配、
 *   概率/百分数引用政策这几项现在仍在产品侧，能力侧不复制第二份）。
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

export async function buildPositioningPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const sections = [
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection() }),
    Object.freeze({ id: 'rules', text: analysisProfileTexts['06-positioning.md'] })
  ]
  return Object.freeze({
    profileId: positioningProfile.id,
    promptVersion: POSITIONING_PROMPT_VERSION,
    skillVersion: POSITIONING_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([]),
    sections: Object.freeze(sections),
    outputContract: JSON.stringify(analysisPromptSchemaExample(analysisOutputValidationPolicy)),
    readableNames: derivativesReadableNames
  })
}

export { POSITIONING_ANALYSIS_IDS }
