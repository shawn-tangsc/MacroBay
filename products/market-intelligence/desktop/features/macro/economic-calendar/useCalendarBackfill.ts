/**
 * 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。
 * 旧 hook 不传 client 时，仍用产品当前这一个 IPC 客户端。
 */
import { useCalendarBackfill as useCapabilityCalendarBackfill } from '@capabilities/event-watch/ui'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'

export { calendarBackfillPoll } from '@capabilities/event-watch/ui'
export type { CalendarBackfillController, CalendarBackfillItemView } from '@capabilities/event-watch/ui'

export function useCalendarBackfill(
  input: Parameters<typeof useCapabilityCalendarBackfill>[0]
): ReturnType<typeof useCapabilityCalendarBackfill> {
  return useCapabilityCalendarBackfill({ ...input, client: input.client ?? macroEconomicCalendarClient })
}
