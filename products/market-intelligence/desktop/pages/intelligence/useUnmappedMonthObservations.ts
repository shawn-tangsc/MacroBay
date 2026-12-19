/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import {
  useUnmappedMonthObservations as useCapabilityUnmappedMonthObservations,
  type UnmappedMonth, type UnmappedMonthView
} from '@capabilities/event-watch/ui'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'

export type { UnmappedMonth }

export function useUnmappedMonthObservations(input: Readonly<{
  enabled: boolean
  month: string
  locale: 'zh-CN' | 'en-US'
  reloadKey?: number
  read?: (month: string, locale: 'zh-CN' | 'en-US') => Promise<UnmappedMonthView>
}>): UnmappedMonth {
  return useCapabilityUnmappedMonthObservations({
    ...input,
    read: input.read ?? ((month, locale) => marketCalendarClient.queryUnmappedMonth({ month, locale }))
  })
}
