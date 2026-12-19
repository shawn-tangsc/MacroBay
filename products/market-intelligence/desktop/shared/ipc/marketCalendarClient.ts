/** 产品旧路径转发壳（2026-12-20）：市场日历读口已迁入 `capabilities/event-watch/ui/read/`。 */
export {
  marketCalendarClient, codeTableReadOf, eventIndexReadOf, eventListReadOf, eventSourceWritesReadOf,
  mappingRulesReadOf, unmappedMonthViewOf, valueRevisionsReadOf,
  type CalendarValueRevisionEntry, type CalendarValueRevisionRead, type MarketCalendarClient, type UnmappedMonthView
} from '@capabilities/event-watch/ui'
