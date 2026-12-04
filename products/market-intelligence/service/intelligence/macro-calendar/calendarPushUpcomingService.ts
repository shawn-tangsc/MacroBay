import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { buildCalendarManualBroadcast } from './calendarManualBroadcast'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'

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
  | Readonly<{ state: 'sent'; channels: readonly string[]; items: number; overflow: number }>
  | Readonly<{ state: 'failed'; reasonCode?: string }>

export function createCalendarPushUpcomingService(deps: Readonly<{
  readEvents: () => Readonly<{ state: 'available'; events: readonly CalendarBroadcastEvent[] } | { state: 'unavailable'; reason: string }>
  submit: (request: NotificationSubmitRequest) => Promise<unknown>
  timeZone: () => string
  now: () => string
}>): () => Promise<CalendarPushUpcomingResult> {
  return async () => {
    const read = deps.readEvents()
    if (read.state !== 'available') return { state: 'failed', reasonCode: 'calendar-unreadable' }
    const built = buildCalendarManualBroadcast({
      events: read.events, now: deps.now(), timeZone: deps.timeZone()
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
      actions: built.officialUrl === undefined
        ? []
        : [{
          id: 'open-official',
          labelKey: 'notification.action.open-original',
          kind: 'open-external',
          url: built.officialUrl
        }],
      narrowedDisruptionLevels: ['channel'],
      occurredAt: deps.now()
    }
    const receipt = await deps.submit(request) as
      | { kind?: string; reason?: string; delivery?: { channels?: readonly { channelName?: string }[] } }
      | undefined
    if (receipt?.kind === 'rejected') return { state: 'failed', ...(receipt.reason === undefined ? {} : { reasonCode: receipt.reason }) }
    const channels = (receipt?.delivery?.channels ?? [])
      .map((channel) => channel.channelName)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    return { state: 'sent', channels, items: built.items.length, overflow: built.overflow }
  }
}
