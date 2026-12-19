/**
 * 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。
 * 旧 hook 不传 client 时，仍用产品当前这一个 IPC 客户端。
 */
import { useMarketCalendar as useCapabilityMarketCalendar } from '@capabilities/event-watch/ui'
import { marketCalendarClient } from '../../../shared/ipc/marketCalendarClient'

export { marketCalendarReadPolicy } from '@capabilities/event-watch/ui'

export function useMarketCalendar(
  input: Parameters<typeof useCapabilityMarketCalendar>[0]
): ReturnType<typeof useCapabilityMarketCalendar> {
  return useCapabilityMarketCalendar({ ...input, client: input.client ?? marketCalendarClient })
}
