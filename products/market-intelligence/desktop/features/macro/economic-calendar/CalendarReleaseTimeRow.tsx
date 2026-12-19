/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import {
  CalendarReleaseTimeRow as CapabilityCalendarReleaseTimeRow, CalendarTextProvider,
  type CalendarReleaseTimeClientPort, type CalendarReleaseTimeValue
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export { canEditReleaseTime, releaseTimeText } from '@capabilities/event-watch/ui'
export type { CalendarReleaseTimeValue }

export function CalendarReleaseTimeRow(props: Omit<Parameters<typeof CapabilityCalendarReleaseTimeRow>[0], 'client'> & {
  client: CalendarReleaseTimeClientPort
}) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarReleaseTimeRow {...props} /></CalendarTextProvider>
}
