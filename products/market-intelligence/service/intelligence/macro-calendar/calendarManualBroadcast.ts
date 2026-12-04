import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

import { calendarBroadcastNotifTitle, formatCalendarBroadcastRemaining, formatCalendarReminderInstant, renderCalendarBroadcastEventLine } from './calendarEventReminderCopy'
import {
  broadcastOffsetsFor, calendarBroadcastDedupeKey, calendarBroadcastRemainingMinutes,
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
  /** 与自动播报同一句：`12/05 21:30 · 美国 非农就业 · 还有 22 小时`。 */
  line: Readonly<Record<'zh-CN' | 'en-US', string>>
}>

export type CalendarManualBroadcast =
  | Readonly<{
    state: 'send'
    items: readonly CalendarManualBroadcastItem[]
    /** 超出 8 场没列出来的场数；0 表示全列出来了。 */
    overflow: number
    rendered: NotificationContentByLanguage
    /** 只有「恰好一场且有官网页」才有一个 open-external。 */
    officialUrl?: string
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

  const picked: Array<Readonly<{ event: CalendarBroadcastEvent; scheduledMs: number }>> = []
  const seen = new Set<string>()
  for (const event of input.events) {
    // 结算时刻不是发布；没有时刻不猜。
    if (event.instantKind === 'settle') continue
    if (event.scheduledAt === undefined || event.scheduledAt.trim() === '') continue
    const scheduledMs = Date.parse(event.scheduledAt)
    if (!Number.isFinite(scheduledMs)) continue
    if (!inManualWindow(event, nowMs, scheduledMs)) continue
    // 同一对象只列一次（两个月的查询可能各带回一次）。
    if (seen.has(event.eventKey)) continue
    seen.add(event.eventKey)
    picked.push({ event, scheduledMs })
  }
  if (picked.length === 0) return { state: 'none', reason: 'nothing-in-window' }

  picked.sort((left, right) => left.scheduledMs - right.scheduledMs)
  const shown = picked.slice(0, calendarManualBroadcastPolicy.maximumItems)
  const overflow = picked.length - shown.length

  const items: CalendarManualBroadcastItem[] = shown.map(({ event, scheduledMs }) => {
    const remainingMinutes = calendarBroadcastRemainingMinutes(scheduledMs, nowMs)
    const title = event.countryName === undefined ? event.title : `${event.title} · ${event.countryName}`
    // 与自动播报**同一个拼行函数**（时刻 · 名字（＋国家） · 还有多久 · 官网），不再两处各拼一遍。
    const line = (language: 'zh-CN' | 'en-US'): string => renderCalendarBroadcastEventLine({
      scheduledAt: event.scheduledAt!,
      title,
      remainingMinutes,
      ...(event.official === undefined ? {} : { official: event.official }),
      language,
      timeZone: input.timeZone
    })
    return {
      eventKey: event.eventKey,
      title,
      scheduledAt: event.scheduledAt!,
      remainingMinutes,
      line: { 'zh-CN': line('zh-CN'), 'en-US': line('en-US') }
    }
  })

  const header = calendarManualBroadcastPolicy.windowMs / (60 * 60_000)
  /**
   * 截断行（用户 2026-12-04：「另有 7 场」只说数量，读者没法判断）。
   *
   * 两种形态，按长度自适：
   * 1. **优先**把被砍的那几条名字压缩列出来（短名、不带时间与网址）；
   * 2. 压缩后仍超长，就写清「另有 N 条未列出，可在应用日历看 {时刻} 这一档」——
   *    必须点名**同一时刻那一批**，不许只留一个数字。
   */
  const overflowNames = picked.slice(calendarManualBroadcastPolicy.maximumItems)
  // 短名：`title` 已经是名表里的显示名（`renderCalendarReminderEvent` 那一层取的），不再按码查一遍。
  const shortNameOf = (event: CalendarBroadcastEvent): string => event.title
  const overflowLine = (language: 'zh-CN' | 'en-US'): string | undefined => {
    if (overflow === 0) return undefined
    const names = overflowNames.map(({ event }) => (
      language === 'zh-CN' ? shortNameOf(event) : (event.title)))
    const listed = language === 'zh-CN'
      ? `另有 ${overflow} 条：${names.join('、')}（共 ${overflow} 条）`
      : `Also ${overflow} more: ${names.join(', ')} (${overflow} in total)`
    if (listed.length <= calendarManualBroadcastPolicy.overflowListMaxLength) return listed
    const at = formatCalendarReminderInstant(overflowNames[0]!.event.scheduledAt!, language, input.timeZone)
    return language === 'zh-CN'
      ? `另有 ${overflow} 条未列出，可在应用日历看 ${at} 这一档`
      : `Also ${overflow} more not listed; see the ${at} slot in the app calendar`
  }
  const body = (language: 'zh-CN' | 'en-US'): string =>
    [...items.map((item) => item.line[language]), overflowLine(language)].filter((line) => line !== undefined).join('\n')

  const onlyOneWithPage = shown.length === 1 ? shown[0]!.event.officialUrl : undefined
  const triggeredAt = (input.triggeredAt ?? input.now).slice(0, 16)
  return {
    state: 'send',
    items,
    overflow,
    rendered: {
      // 标题与自动播报同源（同一枚徽记）；「接下来 24 小时」那句留在正文首行。
      'zh-CN': {
        title: calendarBroadcastNotifTitle('zh-CN'),
        body: [`接下来 ${header} 小时要关注的发布`, body('zh-CN')].join('\n'),
        reason: '你手动触发了日历播报。'
      },
      'en-US': {
        title: calendarBroadcastNotifTitle('en-US'),
        body: [`Releases to watch in the next ${header} hours`, body('en-US')].join('\n'),
        reason: 'You triggered the calendar broadcast manually.'
      }
    },
    ...(onlyOneWithPage === undefined ? {} : { officialUrl: onlyOneWithPage }),
    // 手动命名空间：不占自动播报的键；同一分钟重复点是同一次。
    dedupeKey: `${calendarManualBroadcastPolicy.namespace}${triggeredAt}`
  }
}
