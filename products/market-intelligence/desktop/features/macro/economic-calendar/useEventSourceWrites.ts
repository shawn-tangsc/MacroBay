/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { useEventSourceWrites as useCapabilityEventSourceWrites } from '@capabilities/event-watch/ui'
import { marketCalendarClient } from '../../../shared/ipc/marketCalendarClient'

export function useEventSourceWrites(
  input: Parameters<typeof useCapabilityEventSourceWrites>[0]
): ReturnType<typeof useCapabilityEventSourceWrites> {
  return useCapabilityEventSourceWrites(input, marketCalendarClient)
}
