/**
 * 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。
 * 旧 hook 不传 client 时，仍用产品当前这一个 IPC 客户端。
 */
import { useCalendarDayBackfillEntry as useCapabilityCalendarDayBackfillEntry } from '@capabilities/event-watch/ui'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'

export type { CalendarDayBackfillEntry } from '@capabilities/event-watch/ui'

export function useCalendarDayBackfillEntry(
  input: Parameters<typeof useCapabilityCalendarDayBackfillEntry>[0]
): ReturnType<typeof useCapabilityCalendarDayBackfillEntry> {
  return useCapabilityCalendarDayBackfillEntry({ ...input, client: input.client ?? macroEconomicCalendarClient })
}
