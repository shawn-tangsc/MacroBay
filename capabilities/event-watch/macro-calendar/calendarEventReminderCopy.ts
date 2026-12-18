import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import {
  calendarBroadcastInterpretationMaxChars, type CalendarBroadcastCandidate,
  type CalendarBroadcastInterpretationText
} from './calendarReleaseBroadcast'

/**
 * 丑牛播报的**徽记与名字，只此一处**（用户 2026-12-04）：自动播报与手动「未来 24 小时发到手机」
 * 共用同一个构造器。徽记不占 AI 分析时间轴的生肖表（那条线不为播报占键），但手机通知必须看得出
 * 是谁播的——所以这份常量是播报自己的唯一来源，不许在别处再写 🐂/丑牛 的字面量。
 */
export const calendarBroadcastBadge = Object.freeze({
  emoji: '🐂',
  'zh-CN': { stem: '丑牛', source: '日历播报' },
  'en-US': { stem: 'Ox', source: 'Calendar broadcast' }
})

/** `🐂 丑牛 · 日历播报` / `🐂 Ox · Calendar broadcast`。 */
export function calendarBroadcastNotifTitle(language: 'zh-CN' | 'en-US' = 'zh-CN'): string {
  const words = language === 'en-US' ? calendarBroadcastBadge['en-US'] : calendarBroadcastBadge['zh-CN']
  return `${calendarBroadcastBadge.emoji} ${words.stem} · ${words.source}`
}

/**
 * 「日历事件开始前」那条通知的成品句子（契约 v2.56：源头拼、平台只挑一份）。
 *
 * 三件事写死在这里：
 * - **分钟数是实际剩余**（候选里算好的），不是配置的提前档——补发那条尤其不能写「60 分钟后」；
 * - **时刻按读者时区显示**，判断却只认 UTC：改时区只改显示，不改「什么时候到点」；
 * - **不写动作指令**（「点开」「查看」这类）：手机上是一条纯文本，动作由界面按钮承担。
 */

const IMPORTANCE_WORD = Object.freeze({
  'zh-CN': { high: '高', medium: '中', low: '低' },
  'en-US': { high: 'High', medium: 'Medium', low: 'Low' }
} as const)

/** `11/07 21:30`：短、带日期，跨零点时不会只看到一个时间。 */
export function formatCalendarReminderInstant(instant: string, language: 'zh-CN' | 'en-US', timeZone: string): string {
  const at = new Date(instant)
  if (!Number.isFinite(at.getTime())) return instant
  try {
    return new Intl.DateTimeFormat(language, {
      timeZone,
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    }).format(at)
  } catch {
    // 时区不可用：宁可给出 UTC 读数，也不要抛——提醒的内容比格式化精度重要。
    return new Intl.DateTimeFormat(language, { timeZone: 'UTC', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).format(at)
  }
}

/**
 * **发布前播报**的成品句子（用户 2026-12-03：去掉关注点以后只剩三样）。
 *
 * 正文就是「什么指标 · 什么时候发 · 还有多久」一句话：不写预期/前值、不写判断、不写动作指令。
 * 「还有多久」用**实际剩余**（候选里算好的），不写档位名——剩 23 小时 56 分钟就该照实说。
 */
export function renderCalendarBroadcastSentence(input: Readonly<{
  candidate: CalendarBroadcastCandidate
  timeZone: string
}>): NotificationContentByLanguage {
  const { candidate } = input
  const timeOf = (language: 'zh-CN' | 'en-US') =>
    formatCalendarReminderInstant(candidate.scheduledAt, language, input.timeZone)
  const left = (language: 'zh-CN' | 'en-US') =>
    formatCalendarBroadcastRemaining(candidate.remainingMinutes, language)
  /**
   * 正文逐行：首行是「什么时候发 · 还有多久」，之后**每条一行**，每行都走
   * `renderCalendarBroadcastEventLine`——与手动播报同一个拼行函数（用户 2026-12-04）。
   */
  const body = (language: 'zh-CN' | 'en-US'): string => [
    language === 'zh-CN'
      ? `${timeOf(language)} 发布 · ${left(language)}`
      : `Releases ${timeOf(language)} · ${left(language)}`,
    ...candidate.items.map((item) => renderCalendarBroadcastEventLine({
      scheduledAt: candidate.scheduledAt,
      title: item.title,
      ...(item.category === undefined ? {} : { category: item.category }),
      ...(item.official === undefined ? {} : { official: item.official }),
      ...(item.interpretationText === undefined ? {} : { interpretationText: item.interpretationText }),
      language,
      timeZone: input.timeZone,
      /** 时刻与「还有多久」只在首行写一次（用户 2026-12-04）。 */
      omitInstant: true
    }))
  ].join('\n')

  return {
    // 标题就是徽记那句：读者在手机上一眼看出「这是丑牛播的」。
    'zh-CN': { title: calendarBroadcastNotifTitle('zh-CN'), body: body('zh-CN'), reason: '你打开了日历事件的发布前播报。' },
    'en-US': { title: calendarBroadcastNotifTitle('en-US'), body: body('en-US'), reason: 'You turned on the pre-release broadcast for calendar events.' }
  }
}

/**
 * **一条事件的播报正文行**（用户 2026-12-04：每条都要看得到官网）。
 *
 * 手动播报与自动播报**共用这一个函数**——两处各拼一遍，迟早出现「手动带官网、自动不带」
 * 或两处措辞不同，而读者看到的却是同一批发布。
 *
 * 顺序：时刻 · 名字（含国家） · 还有多久 · 官网。官网那一段三态：
 * 有官网 → `官网 DOL · https://…`（IM 端能识别成链接）；有码待核 → `官网待核`；
 * 没有指标码 → **这一段整段不出现**（不写「没有官网」，那是替来源下结论）。
 */
/**
 * **类型词**（用户 2026-12-04：「里面有没有说清楚，哪个是指标？哪个是活动？哪个是事件？」）。
 *
 * 三个词与日历页那三档同一份闭集（`economic-indicator` / `central-bank-activity` /
 * `financial-event`），放在名字之后、官网之前——手动与自动都走同一个拼行函数，位置自然一致。
 * 事件没有类型时**不写这一节**：不猜一个词出来。
 */
export function calendarBroadcastKindWord(
  category: 'economic-indicator' | 'central-bank-activity' | 'financial-event' | undefined,
  language: 'zh-CN' | 'en-US'
): string | undefined {
  if (category === undefined) return undefined
  const words = language === 'zh-CN'
    ? { 'economic-indicator': '经济指标', 'central-bank-activity': '央行活动', 'financial-event': '金融事件' }
    : { 'economic-indicator': 'Economic indicator', 'central-bank-activity': 'Central bank', 'financial-event': 'Financial event' }
  return words[category]
}

export function renderCalendarBroadcastEventLine(input: Readonly<{
  scheduledAt: string
  title: string
  category?: 'economic-indicator' | 'central-bank-activity' | 'financial-event'
  /** 给了就写「还有多久」；自动播报的时间只写在首行，所以那里不传。 */
  remainingMinutes?: number
  official?: Readonly<{ kind: 'verified'; agency: string; url: string }> | Readonly<{ kind: 'pending' }>
  /** 已出稿的解读正文（按语言各取各的）：单独一行拼在读数之后，超长按唯一上限截断。 */
  interpretationText?: CalendarBroadcastInterpretationText
  language: 'zh-CN' | 'en-US'
  timeZone: string
  /** 整批播报时：这一行不写时刻（首行已经写过一次）。 */
  omitInstant?: boolean
}>): string {
  const { language } = input
  const parts = [
    ...(input.omitInstant === true ? [] : [formatCalendarReminderInstant(input.scheduledAt, language, input.timeZone)]),
    input.title,
    ...(input.remainingMinutes === undefined ? [] : [formatCalendarBroadcastRemaining(input.remainingMinutes, language)])
  ]
  const kind = calendarBroadcastKindWord(input.category, language)
  if (kind !== undefined) parts.push(kind)
  const page = calendarBroadcastOfficialText(input.official, language)
  if (page !== undefined) parts.push(page)
  const line = parts.join(' · ')
  /** 只取**这一种语言**的正文：另一种语言的正文不顶替，缺了就是这一段不出现。 */
  const ownText = input.interpretationText?.[language]
  if (ownText === undefined) return line
  /** 解读另起一行（不并进读数那串）；超长留前 N 字 + `…`，N 只读一处常量。没有就不出现。 */
  const clipped = ownText.length > calendarBroadcastInterpretationMaxChars
    ? `${ownText.slice(0, calendarBroadcastInterpretationMaxChars)}…`
    : ownText
  return `${line}\n${language === 'zh-CN' ? '解读' : 'Interpretation'}：${clipped}`
}

/** 官网那一段的三种写法；没有官网来源时**不返回任何东西**（调用方不画这一段）。 */
export function calendarBroadcastOfficialText(
  official: Readonly<{ kind: 'verified'; agency: string; url: string }> | Readonly<{ kind: 'pending' }> | undefined,
  language: 'zh-CN' | 'en-US'
): string | undefined {
  if (official === undefined) return undefined
  if (official.kind === 'pending') return language === 'zh-CN' ? '官网待核' : 'Official page pending review'
  return language === 'zh-CN' ? `官网 ${official.agency} · ${official.url}` : `Official page ${official.agency} · ${official.url}`
}

/** 「还有 23 小时 56 分钟」/「还有 9 分钟」：只写实际剩余，不写档位。 */
export function formatCalendarBroadcastRemaining(minutes: number, language: 'zh-CN' | 'en-US'): string {
  const safe = Math.max(1, Math.round(minutes))
  const hours = Math.floor(safe / 60)
  const rest = safe % 60
  if (language === 'zh-CN') {
    if (hours === 0) return `还有 ${rest} 分钟`
    return rest === 0 ? `还有 ${hours} 小时` : `还有 ${hours} 小时 ${rest} 分钟`
  }
  if (hours === 0) return `in ${rest} min`
  return rest === 0 ? `in ${hours} h` : `in ${hours} h ${rest} min`
}
