import { calendarOfficialFeedsProjectionPort } from '../application/officialCalendarAvailability'
import { createCalendarReadPort, type MacroEconomicCalendarQuery } from './calendarReadPort'
import type { MarketCalendarBinding } from '../macro-calendar/marketCalendarReadSurface'

/**
 * event-watch 的进程内公开读口（manifest `readPorts` 指向这里）。
 *
 * - `calendarOfficialFeeds`：官方日历 feeds 投影（data-sources 源目录投影需要）；
 * - `queryMarketCalendarMonth`：标准表市场日历的月读口（macro-research / 其它能力经
 *   `ports.readPorts.get('event-watch')` 取）；晚绑定由日历装配根 `wireCalendarReadings` 完成，
 *   未绑定时回 `unavailable`，不把「没接线」说成「本月没有」。
 */
const calendarReadPort = createCalendarReadPort()

/** 装配根绑定标准表市值日历月读口；传 `undefined` 只供用例清理。 */
export function configureEventWatchReadPorts(
  input: Readonly<{
    marketCalendarQuery?: MarketCalendarBinding
    macroEconomicCalendarQuery?: MacroEconomicCalendarQuery
  }> | undefined
): void {
  calendarReadPort.setMarketCalendarQuery(input?.marketCalendarQuery)
  calendarReadPort.setMacroEconomicCalendarQuery(input?.macroEconomicCalendarQuery)
}

export const eventWatchReadPorts = Object.freeze({
  calendarOfficialFeeds: calendarOfficialFeedsProjectionPort(),
  queryMacroEconomicCalendarMonth: calendarReadPort.queryMacroEconomicCalendarMonth,
  queryMarketCalendarMonth: calendarReadPort.queryMarketCalendarMonth
})
