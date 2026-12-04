import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import type { CalendarBroadcastCandidate } from './calendarReleaseBroadcast'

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
  const body = (language: 'zh-CN' | 'en-US'): string => [
    language === 'zh-CN'
      ? `${timeOf(language)} 发布 · ${left(language)}`
      : `Releases ${timeOf(language)} · ${left(language)}`,
    ...candidate.items.map((item) => item.title)
  ].join('\n')

  return {
    // 标题就是徽记那句：读者在手机上一眼看出「这是丑牛播的」。
    'zh-CN': { title: calendarBroadcastNotifTitle('zh-CN'), body: body('zh-CN'), reason: '你打开了日历事件的发布前播报。' },
    'en-US': { title: calendarBroadcastNotifTitle('en-US'), body: body('en-US'), reason: 'You turned on the pre-release broadcast for calendar events.' }
  }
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
