/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import {
  CalendarClientsProvider, CalendarTextProvider,
  MarketCalendarInspector as CapabilityMarketCalendarInspector
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../../shared/ipc/marketCalendarClient'

export { sourceLabel } from '@capabilities/event-watch/ui'
export type { MarketValueWriteClient } from '@capabilities/event-watch/ui'

export function MarketCalendarInspector(props: Parameters<typeof CapabilityMarketCalendarInspector>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarInspector {...props} /></CalendarTextProvider>
  </CalendarClientsProvider>
}
