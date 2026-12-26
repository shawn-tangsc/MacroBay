import { calendarBroadcastOffsetOf, type CalendarBroadcastLogRow, type CalendarBroadcastLogWrite }
  from './calendarBroadcastLog'
import { buildCalendarBroadcastRequest, type CalendarEventReminderDeps }
  from './calendarEventReminderJob'
import { calendarBroadcastDelivery } from './calendarBroadcastDelivery'
import { calendarBroadcastDedupeKey, calendarBroadcastItemsOf,
  calendarBroadcastRemainingMinutes, objectNamesMergedOf } from './calendarReleaseBroadcast'
import type { CalendarReminderEventRead } from './registerCalendarEventReminder'
import { emitCalendarBroadcastMaterialCandidates, calendarBroadcastMaterialItemsOf } from './calendarInternalCandidates'

/**
 * **复盘区「再试一次」**（用户 2026-12-10；Chief 判据）：把某一批（同一 `scheduledAt` + `triggerMode`）
 * 再发一次，走**自动播报那同一条写入口**——同一个 `submit`、同一个 `recordBroadcast`、
 * 同一个请求拼装（`buildCalendarBroadcastRequest`）与同一个交付判定（`calendarBroadcastDelivery`）。
 *
 * 四条口径，对应四条判据：
 * 1. **不是第二条通道**：这里没有自己的提交器、没有自己的表——依赖就是作业那两份函数；
 * 2. **窗口外也真发**：只看「这一批还没开始」（`scheduledAt > now`），不再套 15 分钟判定窗——
 *    那一档已经因为错过窗口被记过 `missed-window`，重试就是要越过它；
 * 3. **只重排这一批**：目标就是 `scheduledAt + triggerMode`，别的批一个字不动；
 * 4. **已有交付的行不许被覆盖**：这一批里只要有一行是 `submitted/partial`，拒绝（`already-delivered`）。
 *    重试产生的是**新的一行**（`attempt` 递增、`retryOf` 指向第一次那条），原行留给复盘。
 */
export type CalendarBroadcastRetryTarget = Readonly<{
  /** 这一批的发布时刻（UTC ISO）。 */
  scheduledAt: string
  /** 这一批是哪来的：四档那一拍还是读者手动点的那一次。 */
  triggerMode: 'manual' | 'auto'
}>

export type CalendarBroadcastRetryDeps = Readonly<{
  /** 复盘读口（全部尝试，含失败行）：这一批试过几次、成没成只看它。 */
  listAttempts: () => readonly CalendarBroadcastLogRow[]
  /** 与作业同一个事件读口：重试用的是**现在**的日历，不是上一次的摘要。 */
  readEvents: () => CalendarReminderEventRead
  submit: CalendarEventReminderDeps['submit']
  recordBroadcast: NonNullable<CalendarEventReminderDeps['recordBroadcast']>
  now: () => string
  timeZone: () => string
  /** 按（事件键, 语言）取已出稿的解读正文：与自动播报同一个读口。 */
  interpretationTextOf?: (eventKey: string, language: 'zh-CN' | 'en-US') => string | undefined
}>

export type CalendarBroadcastRetryUnavailableReason =
  /** 这一批已经发出去过：不许覆盖交付行，也不许再发一次。 */
  | 'already-delivered'
  /** 这一批在记录里找不到（可能已被清理）。 */
  | 'not-found'
  /** 事件已经开始了：这时候再补一条「还有 N 分钟」是假话。 */
  | 'event-started'
  /** 手动/日期类这种没有「提前多少分钟」的档：不支持重发。 */
  | 'not-retryable'
  /** 日历读不到（不是「没有这件事」）。 */
  | 'calendar-unreadable'
  /** 这一批的事件已经不在日历里了（改期/删了）。 */
  | 'events-gone'
  /** 提交这一跳自己炸了：已按失败落行，可再试。 */
  | 'submit-error'
  /** 手机那一跳没成：已按失败落行并留了失败码。 */
  | 'not-delivered'

export type CalendarBroadcastRetryResult =
  | Readonly<{ state: 'queued'; attempt: number }>
  | Readonly<{ state: 'unavailable'; reasonCode: CalendarBroadcastRetryUnavailableReason }>

const unavailable = (reasonCode: CalendarBroadcastRetryUnavailableReason): CalendarBroadcastRetryResult =>
  Object.freeze({ state: 'unavailable', reasonCode })

export async function retryCalendarBroadcastBatch(
  deps: CalendarBroadcastRetryDeps,
  target: CalendarBroadcastRetryTarget
): Promise<CalendarBroadcastRetryResult> {
  const attempts = deps.listAttempts()
    .filter((row) => row.scheduledAt === target.scheduledAt && row.trigger === target.triggerMode)
  if (attempts.length === 0) return unavailable('not-found')
  // 交付行不许被覆盖：这一批成过一次，就不再发。
  if (attempts.some((row) => row.submitState === 'submitted' || row.submitState === 'partial')) {
    return unavailable('already-delivered')
  }
  const ordered = [...attempts].sort((left, right) =>
    left.submittedAt.localeCompare(right.submittedAt) || left.id.localeCompare(right.id))
  const first = ordered[0]!
  const latest = ordered[ordered.length - 1]!
  const offsetMinutes = calendarBroadcastOffsetOf(latest.slot)
  if (offsetMinutes === undefined) return unavailable('not-retryable')

  const nowIso = deps.now()
  const nowMs = Date.parse(nowIso)
  const scheduledMs = Date.parse(target.scheduledAt)
  if (!Number.isFinite(nowMs) || !Number.isFinite(scheduledMs)) return unavailable('not-found')
  // 已经开始的这一场不再补「还有 N 分钟」的提醒：那是假话。
  if (scheduledMs <= nowMs) return unavailable('event-started')

  const eventsRead = deps.readEvents()
  if (eventsRead.state === 'unavailable') return unavailable('calendar-unreadable')
  const group = eventsRead.events.filter((event) => event.scheduledAt === target.scheduledAt
    && (latest.countryCode === undefined || event.countryCode === latest.countryCode))
  if (group.length === 0) return unavailable('events-gone')

  const candidate = Object.freeze({
    ...(latest.countryCode === undefined ? {} : { countryCode: latest.countryCode }),
    scheduledAt: target.scheduledAt,
    offsetMinutes,
    remainingMinutes: calendarBroadcastRemainingMinutes(scheduledMs, nowMs),
    items: calendarBroadcastItemsOf(group, deps.interpretationTextOf),
    dedupeKey: calendarBroadcastDedupeKey({ scheduledAt: target.scheduledAt, offsetMinutes,
      ...(latest.countryCode === undefined ? {} : { countryCode: latest.countryCode }) })
  })
  const attempt = Math.max(...attempts.map((row) => row.attempt ?? 1)) + 1
  /** 写一行：id 仍是这一批的身份（`auto:` 前缀），重发只是 `attempt` 加一、`retryOf` 指向第一次。 */
  const record = (submit: CalendarBroadcastLogWrite['submit']): void => {
    deps.recordBroadcast({
      id: `auto:${candidate.dedupeKey}`,
      trigger: target.triggerMode === 'manual' ? 'manual' : 'auto',
      slot: latest.slot,
      scheduledAt: candidate.scheduledAt,
      ...(candidate.countryCode === undefined ? {} : { countryCode: candidate.countryCode }),
      items: candidate.items.map((item) => item.title),
      objectNames: objectNamesOf(candidate.items),
      workLogFacts: workLogFactsOf(candidate.items),
      itemKeys: candidate.items.map((item) => item.eventKey),
      summary: candidate.items.map((item) => item.title).join(' · '),
      submit,
      submittedAt: deps.now(),
      retryOf: first.id,
      attempt
    })
  }
  try {
    const receipt = await deps.submit(buildCalendarBroadcastRequest(candidate,
      { now: deps.now, timeZone: deps.timeZone }))
    const sent = calendarBroadcastDelivery(receipt)
    if (!sent.delivered) {
      record({ state: 'failed', failureCode: sent.reason ?? 'channel-rejected' })
      return unavailable('not-delivered')
    }
    record({ state: 'delivered' })
    void emitCalendarBroadcastMaterialCandidates({ items: calendarBroadcastMaterialItemsOf(candidate.items, candidate.scheduledAt), timeZone: deps.timeZone() })
    return Object.freeze({ state: 'queued', attempt })
  } catch {
    record({ state: 'failed', failureCode: 'submit-error' })
    return unavailable('submit-error')
  }
}

/**
 * 殿行要的候选事实（用户 2026-12-11）：期次与**机构预期**只从这一批候选取。
 * 期次不按发布日反推；机构预期取不到就不带（盘口概率不算机构预期）。
 * 这两个值只进殿行参数，**不进播报日志表**。
 */
/**
 * 殿行要的候选事实：**逐条**带期次与机构预期（2026-12-15 真库：同一批九条里两种期次、
 * 四条预期各不相同、六条没有预期）。以前只取第一条铺满整批，九条里六条期次写错、八条预期写错。
 */
function workLogFactsOf(
  items: readonly { periodKey?: string; consensus?: string }[]
): { items: readonly Readonly<{ periodKey?: string; consensus?: string }>[] } {
  return Object.freeze({ items: Object.freeze(items.map((item) => Object.freeze({
    ...(item.periodKey === undefined ? {} : { periodKey: item.periodKey }),
    ...(item.consensus === undefined ? {} : { consensus: item.consensus })
  }))) })
}

/** 纯指标名（不带国家）：殿上 `object` 只取它；没有就不给，渲染侧落 `objectMissing`。 */
function objectNamesOf(items: readonly { objectName?: string; title: string; measure?: string }[]): readonly string[] {
  // 合并同名、标测度：与自动播报**同一处**规则（`objectNamesMergedOf`），不各写一份。
  return objectNamesMergedOf(items)
}
