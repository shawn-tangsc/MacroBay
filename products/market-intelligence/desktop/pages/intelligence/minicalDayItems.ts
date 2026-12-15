import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { marketEventCalendarDay } from '../../features/macro/economic-calendar/economicCalendarDayModel'
import { calendarCountryLabel } from '../../features/macro/economic-calendar/calendarCountryLabel'
import { isSessionOnlyCalendarEvent } from '../../features/macro/economic-calendar/calendarSessionRow'

/**
 * **月格的一格 = 这一天的条目**（从 `MiniReleaseCalendar` 抽出：那个文件到 500 行上限了）。
 *
 * 判据只有两件事：日期按**读者时区**归组（`marketEventCalendarDay`，日期型事件按自己的日期、
 * 不换算）；会期行（日期型央行活动）带 `sessionOnly` 标记——月格名字位不占行、只进数字。
 */
export type Item = Readonly<{ name: string; at: string; state: 'done' | 'todo'; metricKey: string; releaseCount?: number
  /** 会期行（日期型央行活动）：当月格名字位不占行，只进数字（判据在 `calendarSessionRow`）。 */
  sessionOnly?: boolean
  /** 短国名（与右列、卡片同一份解析）；没有国家就是 `—`。 */
  country: string }>
export type Cell = Readonly<{ dateKey: string; day: number; current: boolean; items: readonly Item[] }>

/** 事件按**读者时区**的日期分组，同一天内按时刻升序。 */
export function groupByDay(events: readonly MarketCalendarEvent[], timeZone: string, now: string): ReadonlyMap<string, readonly Item[]> {
  const nowMs = Date.parse(now)
  const byDay = new Map<string, Item[]>()
  for (const event of events) {
    const at = Date.parse(event.scheduledAt)
    if (!Number.isFinite(at)) continue
    const day = marketEventCalendarDay(event, timeZone)
    const items = byDay.get(day) ?? []
    items.push({
      name: event.title, at: event.scheduledAt, state: at <= nowMs ? 'done' : 'todo',
      metricKey: event.eventNameKey ?? event.measureKeys?.[0] ?? '',
      /**
       * 格子里也要看得到国家（用户 2026-11-19：「没国家我哪里知道谁是谁」）。
       * 走**同一份** `calendarCountryLabel`，只把兜底词换成 `—`——格子里不写「未知国家」。
       */
      country: calendarCountryLabel(event, { market: { unknownCountry: '—' } }),
      // 合并后同一期可能发过不止一次：次数跟着条目走，格子里才不会被当成一次。
      ...(event.releaseCount === undefined ? {} : { releaseCount: event.releaseCount }),
      ...(isSessionOnlyCalendarEvent(event) ? { sessionOnly: true } : {})
    })
    byDay.set(day, items)
  }
  for (const items of byDay.values()) items.sort((left, right) => Date.parse(left.at) - Date.parse(right.at))
  return byDay
}
