import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import { calendarBroadcastNotifTitle, formatCalendarBroadcastRemaining, formatCalendarReminderInstant, renderCalendarBroadcastEventLine } from './calendarEventReminderCopy'
import {
  broadcastOffsetsFor, calendarBroadcastRemainingMinutes, displayNameOf,
  isCalendarBroadcastable, type CalendarBroadcastEvent
} from './calendarReleaseBroadcast'

/**
 * **手动触发丑牛播报**（用户 2026-12-04 11:44／11:47）。
 *
 * 与自动播报**同源同一套**：对象判据共用 `isCalendarBroadcastable`，措辞共用
 * `calendarBroadcastTitle` / `formatCalendarReminderInstant` / `formatCalendarBroadcastRemaining`。
 * 这里**不写第二份筛选，也不写第二份措辞**——手动与自动唯一的差别是「谁在什么时候挑了哪一批」：
 * 自动在 24h/2h/1h/10min 四个点各挑一次，手动是把「接下来 24 小时内本来会播的那一批」一次列出来
 * （窗口＝自动播报的最大提前量 24 小时，**不引入第二个窗口口径**）。
 *
 * 三条边界：
 * - 一条消息最多 8 场，超出写「另有 N 场」；
 * - 一条消息只挂一个外链：**恰好一场**且它 `verified` 有官网页时才带，多场不带也不编；
 * - 24 小时内一场都没有 → 不发空推送，返回 `none` 让界面说一句人话。
 */
export const calendarManualBroadcastPolicy = Object.freeze({
  /** 窗口＝自动播报的最大提前量：手动发的是「丑牛本来会播的那一批」。 */
  windowMs: 24 * 60 * 60 * 1_000,
  maximumItems: 8,
  /**
   * 「另有 N 条：…」这一行的长度上限（字符）：超过就退回「未列出，可在应用日历看 {时刻} 这一档」。
   * 取 60 是因为 IM 里一行被折成两行还读得下去；不是消息总长上限。
   */
  overflowListMaxLength: 40,
  /** 手动命名空间：不占自动播报的键与额度，也不影响自动播报。 */
  namespace: 'calendar:manual:' as const
})

export type CalendarManualBroadcastItem = Readonly<{
  eventKey: string
  title: string
  scheduledAt: string
  remainingMinutes: number
  /** 与自动播报同一句：`12/05 21:30 · 美国 非农就业 · 还有 22 小时`（单场时用于对照用例）。 */
  line: Readonly<Record<'zh-CN' | 'en-US', string>>
}>

/** 一场发布：同一国家 + 同一发布时刻（用户 2026-12-04：加拿大与美国同在 21:30 是两场）。 */
export type CalendarManualBroadcastRelease = Readonly<{
  countryCode?: string
  scheduledAt: string
  remainingMinutes: number
  titles: readonly string[]
  /** 逐行正文（已含官网那一段，与自动播报共用同一个拼行函数）。 */
  lines: Readonly<Record<'zh-CN' | 'en-US', readonly string[]>>
}>

export type CalendarManualBroadcast =
  | Readonly<{
    state: 'send'
    items: readonly CalendarManualBroadcastItem[]
    /** 超出 8 场没列出来的场数；0 表示全列出来了。 */
    overflow: number
    rendered: NotificationContentByLanguage
    /** 这一批发布（同一国家+同一时刻），界面按它排段落。 */
    releases: readonly CalendarManualBroadcastRelease[]
    dedupeKey: string
  }>
  | Readonly<{ state: 'none'; reason: 'nothing-in-window' }>

/** 这一场在手动窗口里「本来会不会被自动播」：判据同一份，只是窗口不同。 */
function inManualWindow(event: CalendarBroadcastEvent, nowMs: number, scheduledMs: number): boolean {
  if (!isCalendarBroadcastable(event)) return false
  if (scheduledMs <= nowMs) return false
  // 自动播报最早一档是 24 小时；窗口就用它，不另立第二个数。
  if (scheduledMs - nowMs > Math.max(...broadcastOffsetsFor(event)) * 60_000) return false
  return true
}

export function buildCalendarManualBroadcast(input: Readonly<{
  events: readonly CalendarBroadcastEvent[]
  now: string
  timeZone: string
  /** 触发时刻（ISO，取到分钟）：手动命名空间的一部分。 */
  triggeredAt?: string
}>): CalendarManualBroadcast {
  const nowMs = Date.parse(input.now)
  if (!Number.isFinite(nowMs)) return { state: 'none', reason: 'nothing-in-window' }

  /** 同一场发布＝国家 + 发布时刻；分批判据只一处（与自动播报同一条）。 */
  const byRelease = new Map<string, CalendarBroadcastEvent[]>()
  for (const event of input.events) {
    if (event.instantKind === 'settle') continue
    if (event.scheduledAt === undefined || event.scheduledAt.trim() === '') continue
    const scheduledMs = Date.parse(event.scheduledAt)
    if (!Number.isFinite(scheduledMs)) continue
    if (!inManualWindow(event, nowMs, scheduledMs)) continue
    const key = `${event.countryCode ?? ''}|${event.scheduledAt}`
    const bucket = byRelease.get(key)
    if (bucket === undefined) byRelease.set(key, [event])
    else bucket.push(event)
  }
  if (byRelease.size === 0) return { state: 'none', reason: 'nothing-in-window' }

  const releases: Array<Readonly<{ events: readonly CalendarBroadcastEvent[]; scheduledMs: number }>> =
    [...byRelease.values()]
      .map((events) => ({ events, scheduledMs: Date.parse(events[0]!.scheduledAt!) }))
      .sort((left, right) => left.scheduledMs - right.scheduledMs)
  const shown = releases.slice(0, calendarManualBroadcastPolicy.maximumItems)
  const overflow = releases.length - shown.length
  const header = calendarManualBroadcastPolicy.windowMs / (60 * 60_000)

  // 逐对象一行（按发布顺序展开）：`line` 就是正文里印出来的那一行（时刻只在段落首行写）。
  const items: CalendarManualBroadcastItem[] = shown.flatMap(({ events: group, scheduledMs }) =>
    group.map((event) => {
      const title = event.countryName === undefined
        ? displayNameOf(event) : `${displayNameOf(event)} · ${event.countryName}`
      return {
        eventKey: event.eventKey, title, scheduledAt: event.scheduledAt!,
        remainingMinutes: calendarBroadcastRemainingMinutes(scheduledMs, nowMs),
        line: {
          'zh-CN': manualEventLine(event, 'zh-CN', input.timeZone),
          'en-US': manualEventLine(event, 'en-US', input.timeZone)
        }
      }
    }))

  const sections: CalendarManualBroadcastRelease[] = shown.map(({ events: group, scheduledMs }) => {
    const remainingMinutes = calendarBroadcastRemainingMinutes(scheduledMs, nowMs)
    return {
      ...(group[0]!.countryCode === undefined ? {} : { countryCode: group[0]!.countryCode }),
      scheduledAt: group[0]!.scheduledAt!,
      remainingMinutes,
      titles: group.map((event) => event.countryName === undefined
        ? displayNameOf(event) : `${displayNameOf(event)} · ${event.countryName}`),
      lines: {
        'zh-CN': group.map((event) => manualEventLine(event, 'zh-CN', input.timeZone)),
        'en-US': group.map((event) => manualEventLine(event, 'en-US', input.timeZone))
      }
    }
  })

  const body = (language: 'zh-CN' | 'en-US'): string => {
    const lines: string[] = [language === 'zh-CN'
      ? `接下来 ${header} 小时要关注的发布`
      : `Releases to watch in the next ${header} hours`]
    sections.forEach((release, index) => {
      if (index > 0) lines.push('')
      lines.push(language === 'zh-CN'
        ? `${formatCalendarReminderInstant(release.scheduledAt, language, input.timeZone)} 发布 · ${formatCalendarBroadcastRemaining(release.remainingMinutes, language)}`
        : `Releases ${formatCalendarReminderInstant(release.scheduledAt, language, input.timeZone)} · ${formatCalendarBroadcastRemaining(release.remainingMinutes, language)}`)
      // 「还有多久」只在这一场的第一行写一次，对象逐行（用户 2026-12-04）。
      lines.push(...release.lines[language])
    })
    if (overflow > 0) {
      const hidden = releases.slice(calendarManualBroadcastPolicy.maximumItems)
        .map((entry) => entry.events.map((event) => displayNameOf(event)).join('、'))
        .join('、')
      const listed = language === 'zh-CN' ? `另有 ${overflow} 条：${hidden}（共 ${overflow} 条）` : `${overflow} more: ${hidden}`
      lines.push(language === 'zh-CN' && listed.length <= 40
        ? listed
        : language === 'zh-CN'
          ? `另有 ${overflow} 条未列出，可在应用日历看 ${formatCalendarReminderInstant(
            releases[calendarManualBroadcastPolicy.maximumItems]!.events[0]!.scheduledAt!, language, input.timeZone)} 这一档`
          : `${overflow} more not listed here`)
    }
    return lines.join('\n')
  }

  const triggeredAt = (input.triggeredAt ?? input.now).slice(0, 16)
  return {
    state: 'send',
    items,
    overflow,
    releases: sections,
    rendered: {
      'zh-CN': { title: calendarBroadcastNotifTitle('zh-CN'), body: body('zh-CN'), reason: '你手动触发了日历播报。' },
      'en-US': { title: calendarBroadcastNotifTitle('en-US'), body: body('en-US'), reason: 'You triggered the calendar broadcast manually.' }
    },
    dedupeKey: `${calendarManualBroadcastPolicy.namespace}${triggeredAt}`
  }
}

/** 对象行：与自动播报同一个拼行函数（含官网段），时刻只在段落首行写一次。 */
function manualEventLine(
  event: CalendarBroadcastEvent,
  language: 'zh-CN' | 'en-US',
  timeZone: string
): string {
  return renderCalendarBroadcastEventLine({
    scheduledAt: event.scheduledAt!,
    title: event.countryName === undefined
      ? displayNameOf(event) : `${displayNameOf(event)} · ${event.countryName}`,
    ...(event.category === undefined ? {} : { category: event.category }),
    ...(event.official === undefined ? {} : { official: event.official }),
    language,
    timeZone,
    omitInstant: true
  })
}
