/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { CalendarClientsProvider, EventValueRevisions as CapabilityEventValueRevisions } from '@capabilities/event-watch/ui'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../../shared/ipc/marketCalendarClient'

export function EventValueRevisions(props: Parameters<typeof CapabilityEventValueRevisions>[0]) {
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CapabilityEventValueRevisions {...props} />
  </CalendarClientsProvider>
}
