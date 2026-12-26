import type { NotificationSubmitRequest } from '@platform/notifications/contracts/notificationContracts'

import { macroCalendarAuthorField } from './macroCalendarAuthor'
import { CALENDAR_NOTIFICATION_EVENT_IDS } from '../application/eventWatchIdentity'
import type { CalendarBroadcastLogWrite } from './calendarBroadcastLog'
import { calendarBroadcastDelivery } from './calendarBroadcastDelivery'
import { buildCalendarDayTypeBroadcast, type CalendarDayTypeSources } from './calendarDayTypeBroadcast'
import { buildCalendarManualBroadcast } from './calendarManualBroadcast'
import type { CalendarBroadcastEvent } from './calendarReleaseBroadcast'
import { objectNamesMergedOf } from './calendarReleaseBroadcast'
import { localClockOf, tomorrowOf } from './calendarEventReminderJob'
import { emitCalendarBroadcastMaterialCandidates } from './calendarInternalCandidates'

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
export const CALENDAR_PUSH_UPCOMING_EVENT_ID = CALENDAR_NOTIFICATION_EVENT_IDS.eventUpcoming

/**
 * 手动播报的一次尝试（`marker` 固定，`app.log` 里一眼 grep 得到）。
 *
 * 字段就是排障要的那五个：成没成、列了几条、失败码、走的是哪条通道、通道那一刻的状态。
 * `detail` 放原始原因（如 `option-expiry-not-wired` / `channel-rejected`）——**不截断判断依据**。
 */
export type CalendarManualPushLogLine = Readonly<{
  marker: 'MI_CALENDAR_MANUAL_PUSH'
  ok: boolean
  eventCount: number
  failureCode?: string
  channelName?: string
  channelState?: string
  detail?: string
}>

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
  /**
   * 每点一次都留一行结构化痕迹（用户 2026-12-06）。
   *
   * 为什么必须在这里记：2026-12-06 22:0x 那次点完，通知库里没有记录、`app.log` 里没有任何一行，
   * 读者只看到「原因还不认识」，群里三个人查了半小时。**成功也记**——「没记」和「没发」从此分得开。
   */
  log?: (line: CalendarManualPushLogLine) => void
  /**
   * 播报记录一行（用户 2026-12-09「记录先修」）：**成了写 `delivered`、没成写 `failed`**。
   * 殿上只读 `delivered`；`failed` 那行留给复盘——「点了一次没发出去」在记录里必须留下。
   */
  recordBroadcast?: (row: CalendarBroadcastLogWrite) => void
}>): () => Promise<CalendarPushUpcomingResult> {
  const writeLog = (line: Omit<CalendarManualPushLogLine, 'marker'>): void => {
    deps.log?.({ marker: 'MI_CALENDAR_MANUAL_PUSH', ...line })
  }
  return async () => {
    const read = deps.readEvents()
    if (read.state !== 'available') {
      writeLog({ ok: false, eventCount: 0, failureCode: 'calendar-unreadable', detail: read.reason })
      return { state: 'failed', reasonCode: 'calendar-unreadable' }
    }
    /**
     * 日期类与发布类**同一个窗口、同一张列表**（用户 2026-12-06）。
     * 描述的是「明天」——自动播报也是前一天 20:00 说明天，两处说的是同一天。
     */
    const day = tomorrowOf(localClockOf(deps.now(), deps.timeZone()).day)
    const dayTypeSources = deps.readDayTypeSources?.(day)
    if (dayTypeSources === undefined) {
      // 未接线与读不到是两件事，日志里分开写（接线漏了是代码问题，读不到是数据问题）。
      writeLog({ ok: false, eventCount: read.events.length, failureCode: 'option-expiry-unreadable', detail: 'day-type-source-not-wired' })
      return { state: 'failed', reasonCode: 'option-expiry-unreadable' }
    }
    const dayType = buildCalendarDayTypeBroadcast(dayTypeSources)
    if (dayType.state === 'unavailable') {
      // 具名到底哪一路：`closures-unreadable` / `option-expiry-unreadable`，再带源侧的原始理由。
      const detail = dayType.reason === 'closures-unreadable'
        ? `closures:${describeClosures(dayTypeSources)}`
        : `option-expiry:${describeOptionExpiry(dayTypeSources)}`
      writeLog({ ok: false, eventCount: read.events.length, failureCode: dayType.reason, detail })
      return { state: 'failed', reasonCode: dayType.reason }
    }
    const built = buildCalendarManualBroadcast({
      events: read.events,
      now: deps.now(),
      timeZone: deps.timeZone(),
      ...(dayType.state === 'send' ? { dayTypes: dayType.items.map((item) => ({ day, label: item.label })) } : {})
    })
    if (built.state !== 'send') {
      writeLog({ ok: false, eventCount: 0, failureCode: 'nothing-in-window', detail: `day=${day}` })
      return { state: 'empty', reason: 'nothing-in-window' }
    }
    const request: NotificationSubmitRequest = {
      eventTypeId: CALENDAR_PUSH_UPCOMING_EVENT_ID,
      // 谁产出了这条推送：宏观日历这条线是**辰龙**（`macro-calendar`）。旧值指向已退役的
      // `macro-event-analyst`，读者回复会被交给一个不存在的角色；这里按角色表取，不写死 id。
      // 与自动播报同一个取口（`macroCalendarAuthorField`），免得两处各写一遍三元。
      ...macroCalendarAuthorField(),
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
    // 记录行按**这一批真实列出来的对象**写：只有日期类时也要有行，否则殿上又看不到。
    const first = built.releases[0]
    const firstItem = built.items[0]
    const receipt = await deps.submit(request)
    // 提交成功 ≠ 手机收到（用户 2026-12-06）：推送是提交之后单独一跳，结果只看投递回执。
    const sent = calendarBroadcastDelivery(receipt)
    if (!sent.delivered) {
      const failureCode = sent.reason ?? 'push-not-accepted'
      writeLog({
        ok: false, eventCount: built.items.length,
        failureCode,
        ...(sent.state === undefined ? {} : { channelState: sent.state }),
        ...(sent.reason === undefined ? {} : { detail: sent.reason })
      })
      // 没发出去也留一行（带失败码）：殿上不显示它，但「点了一次没成」查得到。
      if (firstItem !== undefined) {
        deps.recordBroadcast?.({
          id: `manual:${built.dedupeKey}`,
          trigger: 'manual',
          slot: 'manual',
          scheduledAt: first?.scheduledAt ?? firstItem.scheduledAt,
          ...(first?.countryCode === undefined ? {} : { countryCode: first.countryCode }),
          items: built.items.map((item) => item.title),
          objectNames: objectNamesMergedOf(built.items),
          summary: `${built.items.length} 条 · 手动触发`,
          submit: { state: 'failed', failureCode },
          submittedAt: deps.now()
        })
      }
      return { state: 'failed', ...(sent.reason === undefined ? {} : { reasonCode: sent.reason }) }
    }
    const channels = ((receipt as { delivery?: { channels?: readonly { channelName?: string }[] } } | undefined)
      ?.delivery?.channels ?? [])
      .map((channel) => channel.channelName)
      .filter((name): name is string => typeof name === 'string' && name.trim() !== '')
    if (firstItem !== undefined) {
      deps.recordBroadcast?.({
        id: `manual:${built.dedupeKey}`,
        trigger: 'manual',
        slot: 'manual',
        scheduledAt: first?.scheduledAt ?? firstItem.scheduledAt,
        ...(first?.countryCode === undefined ? {} : { countryCode: first.countryCode }),
        items: built.items.map((item) => item.title),
        // 成功行与失败行、自动播报**同一个取法**（`objectNamesMergedOf`）：殿上的对象只放纯指标名。
        // 少了它，内容模块退回 `items`，那一行会印成「非农就业人数 · 美国」。
        objectNames: objectNamesMergedOf(built.items),
        summary: `${built.items.length} 条 · 手动触发`,
        submit: { state: 'delivered' },
        submittedAt: deps.now()
      })
    }
    writeLog({
      ok: true, eventCount: built.items.length,
      ...(channels[0] === undefined ? {} : { channelName: channels[0] }),
      channelState: sent.state ?? 'sent-accepted',
      detail: `channels=${channels.join('|') || '—'} overflow=${built.overflow}`
    })
    void emitCalendarBroadcastMaterialCandidates({
      items: built.items.flatMap((item) => {
        if (item.eventKey.startsWith('daytype:')) return []
        const event = read.events.find((candidate) =>
          candidate.eventKey === item.eventKey && candidate.scheduledAt === item.scheduledAt)
        return event === undefined ? [] : [{
          eventKey: item.eventKey, title: item.title, scheduledAt: item.scheduledAt,
          ...(event.periodKey === undefined ? {} : { periodKey: event.periodKey }),
          ...(event.consensus === undefined ? {} : { consensus: event.consensus }),
          ...(event.official === undefined ? {} : { official: event.official })
        }]
      }),
      timeZone: deps.timeZone()
    })
    return { state: 'sent', channels, items: built.items.length, overflow: built.overflow }
  }
}


/** 休市那一路的原始理由（日志用）。 */
function describeClosures(sources: CalendarDayTypeSources): string {
  const closures = sources.closures
  if (closures === undefined) return 'absent'
  if (closures.state === 'available') return 'available'
  return closures.reason
}

/** 期权到期那一路的原始理由（`option-expiry-not-wired` / `round-stale` / `no-round` …）。 */
function describeOptionExpiry(sources: CalendarDayTypeSources): string {
  const expiry = sources.optionExpiry
  if (expiry === undefined) return 'absent'
  if (expiry.state === 'listed') return 'listed'
  if (expiry.state === 'not-listed') return 'not-listed'
  return expiry.reason
}
