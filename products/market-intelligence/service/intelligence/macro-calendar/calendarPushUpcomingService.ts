import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { calendarBroadcastDelivery } from './calendarBroadcastDelivery'
import { buildCalendarDayTypeBroadcast, type CalendarDayTypeSources } from './calendarDayTypeBroadcast'
import { buildCalendarManualBroadcast } from './calendarManualBroadcast'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import { localClockOf, tomorrowOf } from './calendarEventReminderJob'

/**
 * **手动触发丑牛播报**（用户 2026-12-04 11:44）的提交一跳。
 *
 * 与自动播报同源：对象与措辞都由 `buildCalendarManualBroadcast` 给（它又复用自动播报的判据与措辞件）。
 * 这里只做三件提交侧的事：
 * - **只送手机**：`narrowedDisruptionLevels: ['channel']`；不产生分析运行、不进通知中心；
 * - **官网页至多一个**：恰好一场且 verified 时挂 `open-external`，多场不带；
 * - **空窗口不发**：24 小时内一场都没有 → `empty`，界面说一句人话，绝不发空正文。
 *
 * 关于「多条通道」：平台的多通道是**合法配置**（`useAnalysisConclusionSendReadiness` 的既有口径：
 * ≥1 条照常摆，一条消息发到所有已启用通道，回执里逐通道给结果）。所以这里不替读者挑一条，
 * 也不自己造一个「多通道拒绝」——成功时把回执里的通道名一起交回去，界面点名。
 */
export const CALENDAR_PUSH_UPCOMING_EVENT_ID = 'market-intelligence.calendar.event-upcoming'

export type CalendarPushUpcomingResult =
  | Readonly<{ state: 'empty'; reason: 'nothing-in-window' }>
  /** 日历读不到：**不是**「没有要关注的发布」，界面要说「稍后再试」。 */
  | Readonly<{ state: 'failed'; reasonCode: 'calendar-unreadable' }>
  /**
   * 日期类那一路读不到（期权到期 / 休市）：与自动播报同一条规矩——**不发**，记具名原因。
   * 它一旦读不到，这份列表就不再是「接下来 24 小时」的全集，说「没有」就是编事实。
   */
  | Readonly<{ state: 'failed'; reasonCode: 'option-expiry-unreadable' | 'closures-unreadable' }>
  | Readonly<{ state: 'sent'; channels: readonly string[]; items: number; overflow: number }>
  | Readonly<{ state: 'failed'; reasonCode?: string }>

export function createCalendarPushUpcomingService(deps: Readonly<{
  readEvents: () => Readonly<{ state: 'available'; events: readonly CalendarBroadcastEvent[] } | { state: 'unavailable'; reason: string }>
  submit: (request: NotificationSubmitRequest) => Promise<unknown>
  timeZone: () => string
  now: () => string
  /**
   * 日期类事实（与自动播报 20:00 那一拍**同一个读口**）：`tomorrowOf(今天)` 一天。
   * 不传＝这一路没接线，按「读不到」处理（不发并记具名原因），不许静默当成「没有」。
   */
  readDayTypeSources?: (day: string) => CalendarDayTypeSources
  /** 提交成功 → 写一行播报记录（殿上那一行只代表真发出去了）。 */
  recordBroadcast?: (row: Readonly<{
    id: string; trigger: 'manual' | 'auto'; slot: string; scheduledAt: string
    countryCode?: string; itemCount: number; summary: string; submittedAt: string
  }>) => void
}>): () => Promise<CalendarPushUpcomingResult> {
  return async () => {
    const read = deps.readEvents()
    if (read.state !== 'available') return { state: 'failed', reasonCode: 'calendar-unreadable' }
    /**
     * 日期类与发布类**同一个窗口、同一张列表**（用户 2026-12-06）。
     * 描述的是「明天」——自动播报也是前一天 20:00 说明天，两处说的是同一天。
     */
    const day = tomorrowOf(localClockOf(deps.now(), deps.timeZone()).day)
    const dayTypeSources = deps.readDayTypeSources?.(day)
    const dayType = dayTypeSources === undefined
      ? ({ state: 'unavailable' as const, day, reason: 'option-expiry-unreadable' as const })
      : buildCalendarDayTypeBroadcast(dayTypeSources)
    if (dayType.state === 'unavailable') return { state: 'failed', reasonCode: dayType.reason }
    const built = buildCalendarManualBroadcast({
      events: read.events,
      now: deps.now(),
      timeZone: deps.timeZone(),
      ...(dayType.state === 'send' ? { dayTypes: dayType.items.map((item) => ({ day, label: item.label })) } : {})
    })
    if (built.state !== 'send') return { state: 'empty', reason: 'nothing-in-window' }
    const request: NotificationSubmitRequest = {
      eventTypeId: CALENDAR_PUSH_UPCOMING_EVENT_ID,
      // 手动命名空间：同一分钟重复点是同一次，且**不与自动播报的四档键相撞**。
      dedupeVars: {
        builder: 'template',
        vars: { eventKey: 'manual', scheduledAt: deps.now().slice(0, 16), offsetMinutes: 'manual' }
      },
      rendered: built.rendered,
      // 用户 2026-12-04：播报不再挂官网页（不出现链接动作，正文也没有 URL）。
      actions: [],
      narrowedDisruptionLevels: ['channel'],
      occurredAt: deps.now()
    }
    const receipt = await deps.submit(request)
    // 提交成功 ≠ 手机收到（用户 2026-12-06）：推送是提交之后单独一跳，结果只看投递回执。
    const sent = calendarBroadcastDelivery(receipt)
    if (!sent.delivered) {
      return { state: 'failed', ...(sent.reason === undefined ? {} : { reasonCode: sent.reason }) }
    }
    const channels = ((receipt as { delivery?: { channels?: readonly { channelName?: string }[] } } | undefined)
      ?.delivery?.channels ?? [])
      .map((channel) => channel.channelName)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    // 记录行按**这一批真实列出来的对象**写：只有日期类时也要有行，否则殿上又看不到。
    const first = built.releases[0]
    const firstItem = built.items[0]
    if (firstItem !== undefined) {
      deps.recordBroadcast?.({
        id: `manual:${built.dedupeKey}`,
        trigger: 'manual',
        slot: 'manual',
        scheduledAt: first?.scheduledAt ?? firstItem.scheduledAt,
        ...(first?.countryCode === undefined ? {} : { countryCode: first.countryCode }),
        itemCount: built.items.length,
        summary: `${built.items.length} 条 · 手动触发`,
        submittedAt: deps.now()
      })
    }
    return { state: 'sent', channels, items: built.items.length, overflow: built.overflow }
  }
}
