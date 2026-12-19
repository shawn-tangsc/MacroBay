/**
 * 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。
 * 旧 hook 不传 client 时，仍用产品当前这一个 IPC 客户端。
 */
import { useCalendarBackfillDay as useCapabilityCalendarBackfillDay } from '@capabilities/event-watch/ui'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'

export { calendarBackfillEventKeyOf, missingConsensus } from '@capabilities/event-watch/ui'
export type { CalendarBackfillDayGap, CalendarBackfillDayState } from '@capabilities/event-watch/ui'

export function useCalendarBackfillDay(
  date: string,
  client: Parameters<typeof useCapabilityCalendarBackfillDay>[1] = macroEconomicCalendarClient
): ReturnType<typeof useCapabilityCalendarBackfillDay> {
  return useCapabilityCalendarBackfillDay(date, client)
}
