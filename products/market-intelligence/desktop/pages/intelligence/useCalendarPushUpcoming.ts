/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import {
  useCalendarPushUpcoming as useCapabilityCalendarPushUpcoming, type CalendarPushUpcomingState
} from '@capabilities/event-watch/ui'
import { useAnalysisConclusionSendReadiness } from './useAnalysisConclusionSendReadiness'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'

export type { CalendarPushUpcomingState }

export function useCalendarPushUpcoming(input: Readonly<{
  open: boolean
  locale: 'zh-CN' | 'en-US'
  text: Readonly<{
    pushUpcomingSent: string; pushUpcomingEmpty: string; pushUpcomingFailed: string
    pushUpcomingCalendarUnreadable?: string
  }>
}>): CalendarPushUpcomingState {
  const readiness = useAnalysisConclusionSendReadiness({ open: input.open })
  return useCapabilityCalendarPushUpcoming({
    locale: input.locale,
    text: input.text,
    readiness,
    pushUpcoming: () => macroEconomicCalendarClient.pushUpcomingToPhone()
  })
}
