import type {
  AnalysisPromptSpec,
  AnalysisReadableName,
  AnalysisReadableNames,
  AnalysisRunContext,
  AnalysisTriggerInput,
  AnalysisTriggerMatch
} from '@platform/ai/analysis-run/contracts/hooks'
import { analysisProfileTexts } from '@capabilities/briefing/browser'

import { EVENT_WATCH_OX_AGENT_ID } from '../agents/roles'
import { eventWatchAnalysisVocabulary } from './analysisVocabulary'
import { calendarEventProfile } from './calendarProfile'

/**
 * event-watch 第 3 批 base 钩子：宏观发布档的触发认领与提示词材料。
 *
 * 只走本包公开内容与平台契约：档位取 `calendarEventProfile`（辰龙七问），题面取其中的
 * `questions`（来自 `calendarQuestions`），切片口径取每问的 metric 白名单与家族，领域规则是
 * 本包自己的「发布三条读数要进输出、预期缺失不拿前值顶、calendarEventKey 逐字照抄」。
 * 快照组装与输出校验由后续批次补齐（见 hooks.ts）。
 */
type VocabularyFragment = Readonly<Record<string, string>>

const localizedZh = (fragment: VocabularyFragment): Readonly<Record<string, AnalysisReadableName>> =>
  Object.freeze(Object.fromEntries(
    Object.entries(fragment).map(([key, value]) => [key, Object.freeze({ 'zh-CN': value })])
  ))

/** 本档的可读名表（领域词 → 读者名）；槽位与提示词共用这一份。 */
export const eventWatchReadableNames: AnalysisReadableNames = Object.freeze({
  metric: localizedZh(eventWatchAnalysisVocabulary.metric),
  subject: localizedZh(eventWatchAnalysisVocabulary.subject),
  eventName: localizedZh(eventWatchAnalysisVocabulary.eventName),
  lifecycleState: localizedZh(eventWatchAnalysisVocabulary.lifecycleState),
  caveat: localizedZh(eventWatchAnalysisVocabulary.caveat)
})

/**
 * 日历触发键与模块 id：槽位声明与本档触发门闸共用这一份。
 * `calendar.refresh` 是日历刷新；`signal.macro-calendar.*` 是日历发布信号。
 * 手动键带 `moduleId: 'macro-calendar'` 时同样归这一档。
 */
export const CALENDAR_REFRESH_TRIGGER_KEY = 'calendar.refresh'
export const CALENDAR_SIGNAL_TRIGGER_PREFIX = 'signal.macro-calendar.'
export const CALENDAR_ANALYSIS_MODULE_ID = 'macro-calendar'

export const CALENDAR_EVENT_PROMPT_VERSION = '08-macro-calendar@1'
export const CALENDAR_EVENT_SKILL_VERSION = 'calendar-broadcast-skill-v1'

/**
 * 宏观发布档的提示词领域规则：说要求，不说句式（AGENTS「Constrain AI Output」）。
 * 模型看不到事实时由缺口说明，不在这里造阈值或范本。
 */
export const calendarEventPromptRules =
  '本次是宏观发布解读档。论证区（transmissionHypotheses / supportingEvidence / directions / nextCatalysts）必须引用这场发布的证据；'
  + '这场发布的实际值、市场预期、前值三条读数都要写进输出（knownFacts 或 marketReaction.factIds），缺哪条就在缺口里写清哪条。'
  + '没有市场预期时写「缺乏市场预期」，不拿前值、上一期或别的数据顶替预期，也不据此写「超预期」「低于预期」。'
  + 'nextCatalysts 指向日历上某一场时，calendarEventKey 须逐字照抄输入 facts 里的那条日历事实；不指向具体某一场就不要写这个键。'
  + '输入里带「读者自己录入的数值」时，引用它必须写明是读者录入，不说成官方发布或市场共识。'

/**
 * 领域输出契约扩展（§4.1.15）：平台 `prompt/buildPrompt` 负责通用字段骨架与共享规则，
 * 本档只交宏观发布特有的字段语义与取值约束，不再整份复制 `analysisPromptSchemaExample`。
 */
export const CALENDAR_EVENT_OUTPUT_CONTRACT = [
  '领域扩展（宏观发布）：',
  '- 沿用平台通用顶层字段，不新增顶层字段。发布事实的实际值、市场预期、前值三条读数必须进输出（knownFacts 或 marketReaction.factIds），引用它们的证据句柄只能来自这场发布自己的 evidenceRef。',
  '- 没有市场预期时，不写「超预期」「低于预期」，也不拿前值、上一期或别的数据顶替预期；缺口里写明缺乏市场预期。',
  '- nextCatalysts[].calendarEventKey 只在指向日历上某一场发布时填写，必须逐字照抄输入 facts 里那条日历事实的 calendarEventKey（形如 US.CPI.RELEASE.2026-M08）；对不上会被整份拒绝，不指向具体某一场就省略这个键。',
  '- 输入里带读者自己录入的数值时，引用它必须写明是读者录入，不得说成官方发布或市场共识。'
].join('\n')

/**
 * 触发门闸：认领与产品 canonical 身份同一套判据——
 * `calendar.*` 键、`signal.macro-calendar.*`、以及 `moduleId === 'macro-calendar'` 的触发。
 * 新闻键先排除（`analysisKind: 'news'` 或 `news.*` 归舆情档，不在这里抢）。
 */
export function matchCalendarEventTrigger(input: AnalysisTriggerInput): AnalysisTriggerMatch | undefined {
  const triggerKey = input.triggerKey.trim()
  if (input.analysisKind === 'news' || triggerKey.startsWith('news.')) return undefined
  const moduleId = input.moduleId ?? (triggerKey.startsWith('signal.') ? triggerKey.split('.')[1] : undefined)
  const matched = triggerKey.startsWith('calendar.')
    || triggerKey.startsWith(CALENDAR_SIGNAL_TRIGGER_PREFIX)
    || moduleId === CALENDAR_ANALYSIS_MODULE_ID
  if (!matched) return undefined
  return Object.freeze({
    capabilityId: 'event-watch',
    analysisKind: 'market',
    analysisId: CALENDAR_ANALYSIS_MODULE_ID,
    profileId: calendarEventProfile.id,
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
  return calendarEventProfile.questions
    .map(question => `- ${question.id}: ${localizedQuestion(question, language)}`)
    .join('\n')
}

/** 切片口径：每问带哪些读数、只看最近 24 小时与否、形状、是否骨架问、切空时点名的家族。 */
function slicesSection(language: string): string {
  return calendarEventProfile.questions
    .map(question => {
      const metrics = question.metrics.length === 0 ? '（不带新读数）' : question.metrics.join(', ')
      const recent = question.recentEvents === true ? '；只看最近 24 小时' : ''
      const shape = question.shape === 'chip-line'
        ? '；只回一行方向'
        : question.shape === 'prose-plus-two-lines' ? '；散文＋两行动作' : ''
      const fatal = question.fatal ? '；骨架问（拿不到就整条不发布）' : ''
      const family = question.family === undefined
        ? ''
        : `；切空家族：${language === 'en-US' ? question.family.en : question.family.zh}`
      return `- ${question.id}: ${metrics}${recent}${shape}${fatal}${family}`
    })
    .join('\n')
}

function profileSection(): string {
  const order = calendarEventProfile.dragonSectionOrder
  return [
    `档位：${calendarEventProfile.id}`,
    ...(order === undefined ? [] : [`六段顺序：${order.join(' → ')}`]),
    `建议问：${calendarEventProfile.planQuestionId}；方向问：${calendarEventProfile.chipQuestionId}`,
    `技能：${CALENDAR_EVENT_SKILL_VERSION}（丑牛：${EVENT_WATCH_OX_AGENT_ID}）`
  ].join('\n')
}

function guideSection(): string {
  const text = analysisProfileTexts['08-macro-calendar.md']
  if (text === undefined || text.trim().length === 0) throw new Error('analysis-profile-text-missing')
  return text
}

export async function buildCalendarEventPrompt(input: AnalysisRunContext): Promise<AnalysisPromptSpec> {
  const language = (await input.getLanguage?.()) ?? 'zh-CN'
  const sections = [
    Object.freeze({ id: 'guide', text: guideSection() }),
    Object.freeze({ id: 'profile', text: profileSection() }),
    Object.freeze({ id: 'questions', text: questionsSection(language) }),
    Object.freeze({ id: 'slices', text: slicesSection(language) })
  ]
  return Object.freeze({
    profileId: calendarEventProfile.id,
    promptVersion: CALENDAR_EVENT_PROMPT_VERSION,
    skillVersion: CALENDAR_EVENT_SKILL_VERSION,
    outputSchemaVersion: 3,
    systemRules: Object.freeze([calendarEventPromptRules]),
    sections: Object.freeze(sections),
    outputContract: CALENDAR_EVENT_OUTPUT_CONTRACT,
    readableNames: eventWatchReadableNames
  })
}
