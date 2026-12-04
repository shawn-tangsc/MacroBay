import {
  CALENDAR_REMINDER_LEAD_MINUTES,
  type CalendarReminderImportance,
  type CalendarReminderSettings
} from '../../../contracts/calendarEventReminder'

/**
 * **发布前播报**（用户 2026-12-03 定稿）：四档时点、按对象逐条、只播不解读。
 *
 * 与旧「开始前提醒」的区别只有三条，但每条都是口径：
 * 1. **四档**：发布前 24 小时 / 2 小时 / 1 小时 / 10 分钟各一条（不再读读者那个单一提前档）；
 * 2. **按对象逐条**：一场发布里有几个对象就播几条（经济数据行的每个指标、央行活动、无指标码的
 *    经济事件各算一个对象），**不合并**；
 * 3. **只播报**：正文只有「对象名（＋国家）· 发布时刻 · 还有多久」，不带关注点、不带预期/前值、
 *    不调模型。
 *
 * 范围是「一级 / 二级 / 高重要性」三者之一，**与有没有指标码无关**：央行活动与无码事件按
 * `importance` 判。四档都过线但没播（应用没开、错过窗口）时**不补**，只记具名原因。
 */
export const CALENDAR_BROADCAST_OFFSET_MINUTES = Object.freeze([1440, 120, 60, 10] as const)

/**
 * 「其余全量」只播一次的那一档：在范围内的对象走四档，其余**一律一小时前说一次**。
 *
 * 分两档是为了量级（全量都上四档＝一天上百条），不是为了筛对象：低重要性、未分级、无码事件
 * **照样播**，只是不重复四次。要改这个时点只改这一个数。
 */
export const CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES = 60 as const

export type CalendarBroadcastOffsetMinutes = (typeof CALENDAR_BROADCAST_OFFSET_MINUTES)[number]

/**
 * 每一档的有效命中窗：扫描周期（5 分钟）加一分钟容差。
 *
 * 为什么必须有窗、而不是「到点之后一直算命中」：那会把错过的档位在下一拍补发（用户明确「错过不补」），
 * 也会让 24 小时档一直命到 2 小时档。窗宽＝扫描周期：同一档最多连着命中两拍，而两拍的键**完全相同**，
 * 平台按键合并 → 读者只收到一条；真漏了一拍则记 `missed-window`，不补。
 */
export const CALENDAR_BROADCAST_WINDOW_MS = 5 * 60_000

export type CalendarBroadcastEvent = Readonly<{
  /** 稳定身份（`observationKey ?? eventKey`）：去重键用它，不用每批都变的 `eventKey`。 */
  eventKey: string
  title: string
  /** 国家显示名（中文「美国」）；没有就不带这一节。 */
  countryName?: string
  scheduledAt?: string
  /** 源/表给的档位；缺省＝未分级，只有 `importance` 判高时才播。 */
  importance?: CalendarReminderImportance
  /** 指标分级：1 一级、2 二级；没有指标码的央行活动与事件没有这个字段。 */
  tier?: 1 | 2
  /**
   * 官网页地址（**只从码表的 `officialSource` 取**，`verified` 才有）。
   * 待核 / 无指标码一律不带：宁可没有链接，也不拿机构主页顶。
   */
  officialUrl?: string
  instantKind: 'start' | 'settle'
}>

export type CalendarBroadcastCandidate = Readonly<{
  eventKey: string
  title: string
  countryName?: string
  /** 官网页：正文里不写，只走 `open-external` 动作（手机末尾那行由平台附）。 */
  officialUrl?: string
  scheduledAt: string
  offsetMinutes: CalendarBroadcastOffsetMinutes
  /** 实际剩余分钟（向上取整、最小 1）：正文里的「还有多久」用它，不写档位。 */
  remainingMinutes: number
  /** `calendar-broadcast:{eventKey}:{scheduledAt}:{offsetMinutes}`——同一对象同一档只播一次。 */
  dedupeKey: string
}>

export type CalendarBroadcastSkipReason =
  | 'reminder-disabled'
  | 'missing-schedule'
  | 'already-started'
  | 'not-broadcastable'
  | 'settlement-instant'
  | 'missed-window'
  | 'settings-unreadable'
  /** 日历这一批读不到（不是「没有」）：不发并记具名原因。 */
  | 'calendar-unreadable'

export type CalendarBroadcastSelection = Readonly<{
  candidates: readonly CalendarBroadcastCandidate[]
  skipped: Readonly<Partial<Record<CalendarBroadcastSkipReason, number>>>
}>

/** 同一对象同一档只播一次：键里带档位，四档因此是四条互不相同的键。 */
export function calendarBroadcastDedupeKey(input: Readonly<{
  eventKey: string
  scheduledAt: string
  offsetMinutes: CalendarBroadcastOffsetMinutes
}>): string {
  return `calendar-broadcast:${input.eventKey}:${input.scheduledAt}:${input.offsetMinutes}`
}

/** 实际剩余分钟：向上取整、最小 1——不写「0 分钟后」，那等于说已经发生了。 */
export function calendarBroadcastRemainingMinutes(scheduledAtMs: number, nowMs: number): number {
  return Math.max(1, Math.ceil((scheduledAtMs - nowMs) / 60_000))
}

/**
 * 走**四档**的对象：一级 / 二级 / 高重要性，三者之一。
 *
 * **不看有没有指标码**（用户 2026-12-03）：FOMC 决议、主席讲话、无码的高重要性事件都算。
 */
export function isCalendarBroadcastable(event: Pick<CalendarBroadcastEvent, 'tier' | 'importance'>): boolean {
  return event.tier === 1 || event.tier === 2 || event.importance === 'high'
}

/**
 * 一条对象该在哪些档位播（用户 2026-12-03 23:4x 最终口径）：
 * **四档**给一级/二级/高重要性；**其余全量只播一次**（`CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES`）。
 *
 * 两档是节奏，不是筛对象——所以这个函数**永不为空**：日历页上有的行，都播。
 */
export function broadcastOffsetsFor(event: Pick<CalendarBroadcastEvent, 'tier' | 'importance'>): readonly number[] {
  return isCalendarBroadcastable(event) ? CALENDAR_BROADCAST_OFFSET_MINUTES : [CALENDAR_BROADCAST_SINGLE_OFFSET_MINUTES]
}

export function selectCalendarReleaseBroadcasts(input: Readonly<{
  events: readonly CalendarBroadcastEvent[]
  settings: Pick<CalendarReminderSettings, 'enabled'>
  now: string
}>): CalendarBroadcastSelection {
  const candidates: CalendarBroadcastCandidate[] = []
  const skipped: Partial<Record<CalendarBroadcastSkipReason, number>> = {}
  const skip = (reason: CalendarBroadcastSkipReason, count = 1): void => {
    skipped[reason] = (skipped[reason] ?? 0) + count
  }
  if (!input.settings.enabled) {
    if (input.events.length > 0) skip('reminder-disabled', input.events.length)
    return { candidates, skipped }
  }
  const nowMs = Date.parse(input.now)
  if (!Number.isFinite(nowMs)) return { candidates, skipped }

  for (const event of input.events) {
    // 「结算」不是发布：提醒句说的是「几分钟后发布」，套在期权到期上就是一句错话。
    if (event.instantKind === 'settle') { skip('settlement-instant'); continue }
    if (event.scheduledAt === undefined || event.scheduledAt.trim() === '') { skip('missing-schedule'); continue }
    const scheduledMs = Date.parse(event.scheduledAt)
    if (!Number.isFinite(scheduledMs)) { skip('missing-schedule'); continue }
    if (scheduledMs <= nowMs) { skip('already-started'); continue }

    const remainingMs = scheduledMs - nowMs
    let hit = false
    for (const offsetMinutes of broadcastOffsetsFor(event) as readonly (typeof CALENDAR_BROADCAST_OFFSET_MINUTES[number])[]) {
      const offsetMs = offsetMinutes * 60_000
      if (remainingMs > offsetMs) continue
      if (remainingMs <= offsetMs - CALENDAR_BROADCAST_WINDOW_MS) {
        // 这一档已经过去了：错过不补，只记一条具名原因（应用没开、扫描漏拍都落在这里）。
        skip('missed-window')
        continue
      }
      hit = true
      candidates.push({
        eventKey: event.eventKey,
        title: event.title,
        ...(event.countryName === undefined ? {} : { countryName: event.countryName }),
        ...(event.officialUrl === undefined ? {} : { officialUrl: event.officialUrl }),
        scheduledAt: event.scheduledAt,
        offsetMinutes,
        remainingMinutes: calendarBroadcastRemainingMinutes(scheduledMs, nowMs),
        dedupeKey: calendarBroadcastDedupeKey({
          eventKey: event.eventKey, scheduledAt: event.scheduledAt, offsetMinutes
        })
      })
    }
    if (!hit) {
      // 还没进 24 小时档：正常在外面等，不算「错过」也不算「不播」。
    }
  }
  return { candidates, skipped }
}

/** 四档只在这里写一份，界面/文案要列档位时读它，不再各自抄一遍。 */
export function calendarBroadcastOffsetChoices(): readonly CalendarBroadcastOffsetMinutes[] {
  return CALENDAR_BROADCAST_OFFSET_MINUTES
}

/** 旧口径仍在用的常量（读者设置里的提前档），保留导出避免调用点断裂。 */
export const calendarLegacyReminderLeadMinutes = CALENDAR_REMINDER_LEAD_MINUTES
