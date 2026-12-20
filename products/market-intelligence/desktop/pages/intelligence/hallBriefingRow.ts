import { formatShellYearMonth } from '@platform/ui/time/shellTimeFormat'
import type { MarketAnalysisTimelineEntry } from '../../shared/ipc/marketAnalysisTimelineViews'
import { agentRoles } from '@products/market-intelligence/catalogs/agentRoleCatalog'
import { analysisFailureReasonOf } from '@capabilities/briefing/browser'
import { MODULE_ZODIAC, dshAnalysisRoleForTrigger } from '@products/market-intelligence/service/intelligence/analysis-runtime/analysisDshRoles'
import { analysisPosterBadgeForRun, type AnalysisPosterBadgeForRun } from './analysisPosterBadges'

/**
 * 这一行要不要挂「背景新闻」。
 *
 * 判据是**这次运行自己的触发键**（用户 2026-12-07 16:1x）：只有新闻驱动的运行
 * （`news.manual` / `signal.news-sentiment.*`）才有一条「背景新闻」；盘口、模块信号、
 * 手动选档这些行挂到消息面组上时，那条标题属于那个组，不属于这次运行——照旧渲染就变成
 * 「酉鸡 · 定时盘口」下面挂一条 Qantas 新闻。
 *
 * 三态：触发键**缺席**（旧主进程写下的行）按原样显示，不改写历史观感；
 * 缺席之外，只有新闻触发才显示；`groupSubject` 为空就没有可显示的东西。
 */
export function backgroundNewsOf(entry: MarketAnalysisTimelineEntry): string | null {
  if (entry.groupType !== 'sentiment') return null
  const subject = entry.groupSubject
  if (subject === undefined || subject === null || subject.trim() === '') return null
  const triggerKey = entry.triggerKey
  if (triggerKey === undefined) return subject
  return triggerKey === 'news.manual' || triggerKey.startsWith('signal.news-sentiment.') ? subject : null
}

/**
 * 时间轴上「日报那一行」的三处判断（从列表组件抽出来：那份文件贴着行数门禁，且这三条要能单测）。
 *
 * 徽记走**唯一那张表**（`dailyBriefing` → 🐰 卯兔，精确键 `briefing.entry`，不解析前缀）；
 * 点开进**那一期日报**（带 `briefingRef`），分析行照旧；失败句子走日报自己的文案表，裸码不上屏。
 */
export function runBadgeOf(entry: MarketAnalysisTimelineEntry): AnalysisPosterBadgeForRun | undefined {
  return entry.briefingRef === undefined
    ? analysisPosterBadgeForRun({ moduleId: entry.moduleId, triggerKey: entry.triggerKey ?? entry.triggerStatus?.triggerKey })
    : analysisPosterBadgeForRun({ moduleId: null, triggerKey: 'briefing.entry' })
}

export function activateOf(
  entry: MarketAnalysisTimelineEntry,
  hooks: Readonly<{
    onOpenDailyBriefing?: (edition: Readonly<{ editionDate: string; periodId: string }>) => void
    /** 播报行点开去日历看那一场；`timeZone` 是读者时区（月份按它算，不按 UTC）。 */
    onOpenCalendar?: (month: string) => void
    timeZone?: string
    onSelect?: (entry: MarketAnalysisTimelineEntry) => void
    select: () => void
  }>
): (() => void) | undefined {
  if (entry.briefingRef !== undefined) {
    const edition = entry.briefingRef
    return hooks.onOpenDailyBriefing === undefined ? undefined : () => hooks.onOpenDailyBriefing!(edition)
  }
  if (entry.broadcastRef !== undefined) {
    const month = broadcastMonthOf(entry, hooks.timeZone ?? 'UTC')
    return hooks.onOpenCalendar === undefined || month === undefined ? undefined : () => hooks.onOpenCalendar!(month)
  }
  return () => (hooks.onSelect ? hooks.onSelect(entry) : hooks.select())
}

/** 播报那一行去日历要的是哪个月（`YYYY-MM`，读者时区）；发布时刻读不出来就不给。 */
export function broadcastMonthOf(entry: MarketAnalysisTimelineEntry, timeZone: string): string | undefined {
  const scheduledAt = entry.broadcastRef?.scheduledAt
  if (scheduledAt === undefined || !Number.isFinite(Date.parse(scheduledAt))) return undefined
  return formatShellYearMonth(new Date(scheduledAt), timeZone)
}

/**
 * 整行可点时的那句可访问名（日报说「哪一期」、播报说「哪一场」）。
 *
 * 整行是一个动作、没有可见按钮，读屏只有名字能说明白点下去会发生什么；时刻走调用方传进来的
 * 统一格式化（读者时区），这里不拼日期。
 */
export function rowOpenLabelOf(
  entry: MarketAnalysisTimelineEntry,
  resolve: (key: string) => string,
  formattedTime: string
): string | undefined {
  if (entry.briefingRef !== undefined) return resolve('pages.intelligence.portal.analysisTimeline.openBriefingEdition').replace('{time}', formattedTime)
  if (entry.broadcastRef !== undefined) return resolve('pages.intelligence.portal.analysisTimeline.openCalendarBroadcast').replace('{time}', formattedTime)
  return undefined
}

/**
 * 这一行身份行下面要显示的那句摘要（分析行返回 `undefined`：它们的摘要是「结论摘录」，
 * 另走可读化那一层，不从这里出）。
 */
export function hallRowExcerptOf(entry: MarketAnalysisTimelineEntry): string | undefined {
  return briefingExcerptOf(entry) ?? broadcastExcerptOf(entry)
}

/** 播报行的那句摘要（播报正文首行/前两行）；空就不画。 */
export function broadcastExcerptOf(entry: MarketAnalysisTimelineEntry): string | undefined {
  if (entry.broadcastRef === undefined) return undefined
  const text = entry.safeExcerpt?.trim()
  return text === undefined || text === '' ? undefined : text
}

/**
 * 作者那一列缺席时，用**这次运行的模块归属**兜底（用户 2026-12-07 09:5x：「立即分析」下拉选了某一档）。
 *
 * 为什么需要兜底：选了寅虎、运行却在作者解析之前就失败（例如 `text-invoker-missing`）时，
 * `author_bot_id` 是空——那一行就成了「这次没记录是谁写的」，读者看不出自己点的是哪一档。
 * 模块归属是运行行自己的列，不依赖作者解析，所以按它署那一枚生肖。
 * 认不出（`null`／旧行／不在闭集里）就返回 `undefined`，仍然说「不知道」，不猜。
 */
function moduleZodiacKeyOf(moduleId: string | null | undefined, triggerKey: string | undefined): string | undefined {
  if (typeof moduleId !== 'string') return undefined
  if (Object.hasOwn(MODULE_ZODIAC, moduleId)) return MODULE_ZODIAC[moduleId]
  // 手动入口的模块列还可以是 `ust-rates`（宏观页「叫辰龙解读」）：它不在信号闭集里，
  // 落款由**唯一那处**角色解析按「触发键 + 模块」给（美债并进宏观发布，署辰龙）。
  return dshAnalysisRoleForTrigger(triggerKey ?? 'manual.refresh', moduleId)?.zodiacKey
}

/**
 * 「这一版是谁写的」：作者角色键 → 徽记 + 名称（`agentRoles` 是唯一真源，不写死某个 bot）。
 * 三态：没这一列（旧主进程）→ 不知道；`null`（产品侧作者）→ 落模块归属，再没有才是不知道；
 * 有值 → 那只生肖。
 */
export function authorSentencePrefixOf(
  entry: MarketAnalysisTimelineEntry,
  resolve: (key: string) => string
): string {
  const roleKey = entry.authorRoleKey === undefined || entry.authorRoleKey === null
    ? moduleZodiacKeyOf(entry.moduleId, entry.triggerKey)
    : entry.authorRoleKey
  // 两个来源的键不同：作者那列是 **agentId**（`zodiac-rooster`），模块归属那列是**徽记键**
  // （`scheduledOpen`）。两处都认，别把其中一种当成人名。
  const role = roleKey === undefined
    ? undefined
    : agentRoles.find(candidate => candidate.agentId === roleKey) ??
      agentRoles.find(candidate => candidate.zodiacKey === roleKey)
  if (role === undefined) return resolve('pages.intelligence.portal.analysisTimeline.failureAuthorUnknown')
  return resolve('pages.intelligence.portal.analysisTimeline.failureAuthor').replace('{who}', `${role.emoji} ${role.title}`)
}

export function failureSentenceOf(
  entry: MarketAnalysisTimelineEntry,
  text: Readonly<{ failureReasons: Readonly<Record<string, string>> }>,
  resolve: (key: string) => string
): string | undefined {
  if (entry.status !== 'failed') return undefined
  if (entry.briefingRef !== undefined) {
    // 日报的码到句子有**日报自己那张表**（`dashboard.dailyBriefing.aiSettings.failure`），这里只查它；
    // 查不到就说「原因没有记录」——裸码上屏比没有原因更糟，而「读不到」和「没有原因」也不能混。
    const code = entry.failureCode
    const reason = (code === null || code === undefined
      ? ''
      : resolve(`pages.intelligence.portal.dashboard.dailyBriefing.aiSettings.failure.${code}`))
      || resolve('pages.intelligence.portal.analysisTimeline.briefingFailedUnknownReason')
    return resolve('pages.intelligence.portal.analysisTimeline.briefingFailed').replace('{reason}', reason)
  }
  /**
   * 明细码优先（用户 2026-12-08 07:3x）：`dialogue-judgement:number-not-traced:3.7%` 能说清
   * 「第二问里那个 3.7% 找不到出处」，而粗码 `analysis-missing-evidence` 只会给一句
   * 「这一版的输出和本次冻结的证据对不上」——两句话的区别就是读者能不能判断要不要重跑。
   */
  const detailed = dialogueSentenceOf(entry.failureDetailCode, resolve)
  const reason = detailed ?? (entry.failureCode === null || entry.failureCode === undefined ? undefined : text.failureReasons[entry.failureCode])
  return reason === undefined ? undefined : `${authorSentencePrefixOf(entry, resolve)}${reason}`
}

/**
 * 盘口某一问失败 → 读者句子；不是这一形状就返回 undefined（调用方退回按粗码取句）。
 *
 * 文案与详情面板同一张表（`analysisTimeline.failure.dialogue.*`），两处一字不差；
 * 有具体值时用带值那一句，读者才知道是「哪个数」。
 */
function dialogueSentenceOf(
  failureDetailCode: string | undefined,
  resolve: (key: string) => string
): string | undefined {
  const parsed = analysisFailureReasonOf(failureDetailCode)
  if (parsed.kind !== 'dialogue') return undefined
  const base = 'pages.intelligence.portal.analysisTimeline.failure.dialogue'
  const question = resolve(`${base}.questions.${parsed.question}`) || resolve(`${base}.unknownQuestion`)
  const withValue = parsed.reason === 'number-not-traced' && parsed.value !== undefined
    ? resolve(`${base}.numberNotTraced`)
    : ''
  if (withValue !== '') return withValue.replace('{question}', question).replace('{value}', parsed.value ?? '')
  const template = resolve(`${base}.template`)
  if (template === '') return undefined
  const reason = resolve(`${base}.reasons.${parsed.reason}`) || resolve(`${base}.unknownReason`)
  return template.replace('{question}', question).replace('{reason}', reason)
}

/**
 * 日报行整行可点时，读屏念出的那句**可访问名**（用户 2026-12-04）。
 *
 * 整行是一个动作、没有可见按钮，所以名字必须说清「打开的是哪一期」——只有「日报」两个字，
 * 读屏听起来和上面几十行没有区别。时刻走调用方传进来的统一格式化（读者时区），这里不拼日期。
 */
export function briefingOpenLabelOf(
  entry: MarketAnalysisTimelineEntry,
  resolve: (key: string) => string,
  formattedTime: string
): string | undefined {
  if (entry.briefingRef === undefined) return undefined
  return resolve('pages.intelligence.portal.analysisTimeline.openBriefingEdition').replace('{time}', formattedTime)
}

/**
 * 日报行在身份行下面显示的那一句导读。
 *
 * 分析行的摘要是「结论摘录」，要过一遍方向词剥离与可读化；日报行的导读是**编辑写的那句话本身**，
 * 一个字都不该改，所以两者共用同一个元素与样式，但这一层只返回原文（空导读返回 `undefined`，
 * 那一行就干脆不画——不写「暂无导读」；失败行只放具名原因，也不放导读）。
 */
export function briefingExcerptOf(entry: MarketAnalysisTimelineEntry): string | undefined {
  if (entry.briefingRef === undefined || entry.status === 'failed') return undefined
  const text = entry.safeExcerpt?.trim()
  return text === undefined || text === '' ? undefined : text
}
