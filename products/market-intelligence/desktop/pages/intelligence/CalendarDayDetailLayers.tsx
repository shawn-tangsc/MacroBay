/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import {
  CalendarClientsProvider, CalendarDayDetailLayers as CapabilityCalendarDayDetailLayers, CalendarTextProvider
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'

export function CalendarDayDetailLayers(props: Parameters<typeof CapabilityCalendarDayDetailLayers>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarDayDetailLayers {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}
