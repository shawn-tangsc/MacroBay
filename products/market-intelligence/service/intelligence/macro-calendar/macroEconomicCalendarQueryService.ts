/**
 * 转发壳（2026-12-19）：日历查询服务已搬进 `capabilities/event-watch/macro-calendar/`。
 * 旧路径只做转出，消费方一行不动；新代码请直接经 `@capabilities/event-watch` 取。
 */
export {
  createMacroEconomicCalendarQueryService,
  macroEconomicCalendarQueryPolicy
} from '@capabilities/event-watch'

export type {
  MacroCalendarReleaseTimeOverrides,
  MacroEconomicCalendarEventResult,
  MacroEconomicCalendarFomcMeetingView,
  MacroEconomicCalendarMonthResult,
  MacroEconomicCalendarNextFomcResult,
  MacroEconomicCalendarQueryService,
  MacroEconomicCalendarUpcomingFomcResult
} from '@capabilities/event-watch'
