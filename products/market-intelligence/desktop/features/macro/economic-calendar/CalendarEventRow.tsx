/** 转发壳（2026-12-20）：日历事件行已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { CalendarTextProvider, CalendarEventRow as CapabilityCalendarEventRow } from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export function CalendarEventRow(props: Parameters<typeof CapabilityCalendarEventRow>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarEventRow {...props} /></CalendarTextProvider>
}
