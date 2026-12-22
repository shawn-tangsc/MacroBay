import type { DatabaseSync } from 'node:sqlite'

import type { MarketCalendarDayNote, MarketCalendarOptionsExpiry } from '../contracts/marketCalendarPageFieldContracts'
import type { MarketCalendarEvent } from '../contracts/marketCalendarEventContracts'
import { marketCalendarPublicPolicy } from '../contracts/marketCalendarQueryContracts'
import { calendarDayNotesToPageNotes } from './narwhal-holidays/calendarDayNotesProjection'
import { calendarDayNotesAvailability, readCalendarDayNotes } from './narwhal-holidays/calendarDayNotesStore'
import { readOptionsExpiryPageEntries, type OptionsExpirySourceState } from './options-expiry/optionsExpiryPageRead'
import { readOptionsExpiryDaysInMonth } from './options-expiry/optionsExpiryDaysStore'
import { optionsExpirySchedulePolicy } from './options-expiry/optionsExpirySchedule'

/**
 * **月级字段的两个来源，一份实现**（R47 休市标记 + R46 期权到期规模）。
 *
 * 为什么单独成模块：这两个字段原来只在 `wiring/calendarReadings.ts` 里内联地喂给
 * `createStandardMonthPageReader`（AI / 简报 / agent 那一侧），**渲染层那条 IPC 从头到尾没有它们**
 * ——`composeStoredManualCalendar` 出来的页是按观测重建的，根本不知道有这两个字段。
 * 结果：月格没有休市短词、没有「读不到」那句，到期规模也没有数字（真机缺陷 2026-11-26）。
 *
 * 修法只有一条：把供应商抽成函数，**同一份**交给标准月读与渲染口的 IPC 注册处，
 * 谁都不许再写第二套判定。判定本身仍在各自唯一的地方：
 * - 休市三态：`calendarDayNotesAvailability`（页面与交易日集合读同一个结论）；
 * - 到期四态：`readOptionsExpiryPageEntries`。
 */
export type CalendarDayNotesState = typeof marketCalendarPublicPolicy.dayNotesStates[number]

/** 页面要的那两个字段的供应商；`month` 是 `YYYY-MM`，`days` 是到期日的 `YYYY-MM-DD`。 */
export type CalendarMonthLevelProviders = Readonly<{
  dayNotes: (month: string) => Readonly<{ state: CalendarDayNotesState; notes: readonly MarketCalendarDayNote[] }>
  optionsExpiry: (days: readonly string[]) => readonly MarketCalendarOptionsExpiry[]
  /**
   * **该问哪几天的到期规模**（判据在 `optionsExpiryDaysForMonth` 一处）：这个月的到期事件日 ∪
   * 到期表里这个月有行的日子。渲染口与标准月读取同一份——只留事件行那边，日/周档就永远问不到。
   */
  optionsExpiryDays: (month: string, events: readonly MarketCalendarEvent[]) => readonly string[]
  /**
   * **渲染口那条路上「观测里没有、标准表里有」的事件族**（今天只有期权到期）：整月、不分页。
   *
   * 期权到期是规则生成的（每月最后一个周五），只落标准表，观测表里 0 行；而渲染口这条读口
   * 按观测重建页，所以 `events` 里没有它。不并进来，规模就没有「那些天」可问——数字位静默空着
   * （真机 2026-11-27）。缺席＝这条装配没带（旧调用点 / 测试替身），不并。
   */
  venueEvents?: (scope: Readonly<{ month: string; locale: 'zh' | 'en'; asOf: string }>) => readonly MarketCalendarEvent[]
}>

/**
 * 期权到期那个源的**状态**（R46 阻断 1）：开关 + 最近一轮失败码，**不按快照年龄拍阈值**。
 * 原来写在 `wiring/calendarReadings.ts`，挪到这里是为了让两个出口共用同一个形状。
 */
export function optionsExpirySourceState(input: Readonly<{
  enabled: boolean
  fetchFailureCode?: string
}>): Readonly<{ enabled: boolean; lastFailureCode?: string }> {
  return Object.freeze({
    enabled: input.enabled,
    ...(input.fetchFailureCode === undefined ? {} : { lastFailureCode: input.fetchFailureCode })
  })
}

export function createCalendarMonthLevelProviders(input: Readonly<{
  database: DatabaseSync
  /** 读者在设置里还开着「休市与假日」这个源吗（没建过档案默认开）。 */
  isDayNotesSourceEnabled: () => boolean
  /** 读者还开着 Deribit 期权源吗。 */
  isOptionsExpirySourceEnabled: () => boolean
  /** 最近一轮采集的失败码（既有 option-skew 健康读口；`undefined`＝没有失败）。 */
  readOptionsExpiryFailureCode?: () => string | undefined
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>): CalendarMonthLevelProviders {
  return Object.freeze({
    dayNotes: (month) => {
      const year = Number(month.slice(0, 4))
      // **判定只有一处**（`calendarDayNotesAvailability`）：页面与交易日集合读的是同一个结论，
      // 两处不许各判一次——否则假日接口一挂，日历说「读不到」、日报照样按表算还不说 basis。
      const availability = calendarDayNotesAvailability(input.database, year, { sourceEnabled: input.isDayNotesSourceEnabled() })
      if (availability.basis !== 'source') return { state: availability.state, notes: [] }
      const read = readCalendarDayNotes(input.database, month)
      const projected = calendarDayNotesToPageNotes(read.notes, month)
      if (read.dropped + projected.dropped > 0) {
        input.log?.('warn', 'calendar.day-notes-dropped', { month, dropped: read.dropped + projected.dropped })
      }
      return { state: 'available', notes: projected.notes }
    },
    // 期权到期的规模（R46 §6）：只问到期的那些天；空表就是「还没采到」，不是「没有到期」。
    optionsExpiryDays: (month, events) => optionsExpiryDaysForMonth(input.database, month, events),
    optionsExpiry: (days) => {
      const failureCode = input.readOptionsExpiryFailureCode?.()
      return readOptionsExpiryPageEntries(input.database, days, optionsExpirySourceState({
        enabled: input.isOptionsExpirySourceEnabled(),
        ...(failureCode === undefined ? {} : { fetchFailureCode: failureCode })
      }))
    }
  })
}

/**
 * 这一批事件里**属于期权到期这一族**的那些（判据只有 `eventNameKey === 事件码` 一条）。
 *
 * 事件码只在 `optionsExpirySchedulePolicy` 写一次，这里抄一遍就会在改名那天静默漏掉一处：
 * 到期事件认不出来 → 规模问不到那些天 → 数字位没有任何报错地空着。
 */
export function optionsExpiryEventsOf(events: readonly MarketCalendarEvent[]): readonly MarketCalendarEvent[] {
  return events.filter((event) => event.eventNameKey === optionsExpirySchedulePolicy.eventKey)
}

/**
 * 有到期事件的那几天（`YYYY-MM-DD`）。事件键只在 `optionsExpirySchedulePolicy` 写一次，
 * 这里抄一遍就会在改名那天静默漏掉一处。
 */
export function optionsExpiryDaysOf(events: readonly MarketCalendarEvent[]): readonly string[] {
  return [...new Set(optionsExpiryEventsOf(events).map((event) => event.scheduledAt.slice(0, 10)))]
}

/**
 * **该问哪几天的到期规模**：这一天有到期事件 ∪ 这一天在到期表里有行。判据只有这一处。
 *
 * 为什么不能只看事件行：事件行只写月/季档（`mi_calendar_events` 里每月一条），日/周档只作数据行、
 * 不写事件表。原先是 `optionsExpiryDaysOf(events)`，于是 11-26 day、12-04 week 这些**有数、没有事件行**
 * 的日子从来没被问过——数据在表里，界面上看不到（2026-11-26）。
 *
 * 三个问法（标准月页、渲染口补字段、组合层并完事件后）都必须走这一处：各写一份，改口径那天只有
 * 一处生效，另一处静默少问几天。
 */
export function optionsExpiryDaysForMonth(
  database: DatabaseSync,
  month: string,
  events: readonly MarketCalendarEvent[]
): readonly string[] {
  const fromEvents = optionsExpiryDaysOf(events).filter((day) => day.startsWith(`${month}-`))
  // 重叠的天只问一次：并集去重后排序，否则同一天会在页面上出两条同名条目。
  return Object.freeze([...new Set([...fromEvents, ...readOptionsExpiryDaysInMonth(database, month)])].sort())
}

/**
 * 给一页补上月级字段（IPC 出口用）：**源页带了的以源页为准**，没有的才补，
 * 补完再交给 `isMarketCalendarPage` 校验——别在校验之后改形状。
 *
 * 只补在 `available` 的页上；`unavailable` 不编内容（「读不到」不靠补字段救）。
 */
export function withMonthLevelFields(
  value: unknown,
  providers: CalendarMonthLevelProviders | undefined
): unknown {
  if (providers === undefined || typeof value !== 'object' || value === null) return value
  // 端口给的是 `unknown`（各写入路径都可能出错）：形状不对就原样交回去，由出口那次的
  // `isMarketCalendarPage` 拒绝——**补字段不是修形状**。
  const page = value as Readonly<{ state?: unknown; month?: unknown; events?: unknown }>
    & Readonly<Record<'dayNotes' | 'dayNotesState' | 'optionsExpiry', unknown>>
  if (page.state !== 'available' || typeof page.month !== 'string' || !Array.isArray(page.events)) return value
  const read = page.dayNotes === undefined || page.dayNotesState === undefined
    ? providers.dayNotes(page.month) : undefined
  const dayNotesState = page.dayNotesState ?? read?.state
  // 契约：非 `available` 的页不许带任何标记（否则上一年的休市会被读成这一年的）。
  const dayNotes = page.dayNotes ?? (dayNotesState === 'available' && read?.state === 'available' ? read.notes : undefined)
  let optionsExpiry: readonly MarketCalendarOptionsExpiry[] | undefined
  if (page.optionsExpiry === undefined) {
    // 天从**两条路并**：事件行（月/季档，每月一条）+ 表里这个月有行的日子（日/周档没有事件行）。
    const read = providers.optionsExpiry(providers.optionsExpiryDays(page.month, page.events as readonly MarketCalendarEvent[]))
    // 空数组不带上：标准月读也是「没有到期日就不带这个键」（缺席 ≠ 没有到期，但这里两个都一样空）。
    if (read.length > 0) optionsExpiry = read
  }
  return {
    ...(value as Record<string, unknown>),
    ...(dayNotesState === undefined ? {} : { dayNotesState }),
    // `available` 时的空数组是事实（这个月没有休市/假日），照标准月读的形状带出去。
    ...(dayNotes === undefined ? {} : { dayNotes }),
    ...(optionsExpiry === undefined ? {} : { optionsExpiry })
  }
}
