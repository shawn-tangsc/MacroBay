/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import {
  CalendarClientsProvider, CalendarTextProvider,
  EconomicCalendarEventDetail as CapabilityEconomicCalendarEventDetail
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../../shared/ipc/marketCalendarClient'

export { EconomicCalendarEventDetailState } from '@capabilities/event-watch/ui'
export type {
  EconomicCalendarRefreshFeedback, EconomicCalendarRefreshOperation, EconomicCalendarRefreshState
} from '@capabilities/event-watch/ui'

export function EconomicCalendarEventDetail(props: Parameters<typeof CapabilityEconomicCalendarEventDetail>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityEconomicCalendarEventDetail {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}
