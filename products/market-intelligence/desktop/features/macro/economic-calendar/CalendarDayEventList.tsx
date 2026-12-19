/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { CalendarDayEventList as CapabilityCalendarDayEventList, CalendarTextProvider } from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export function CalendarDayEventList(props: Parameters<typeof CapabilityCalendarDayEventList>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarDayEventList {...props} /></CalendarTextProvider>
}
