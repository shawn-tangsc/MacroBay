/** 转发壳（2026-12-20）：日历详情抽屉已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { CalendarTextProvider, CalendarDetailPanelPolicy, CalendarInspector as CapabilityCalendarInspector } from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export { CalendarDetailPanelPolicy }

export function CalendarInspector(props: Parameters<typeof CapabilityCalendarInspector>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarInspector {...props} /></CalendarTextProvider>
}
