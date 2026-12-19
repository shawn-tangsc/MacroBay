/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { CalendarTextProvider, MarketValueRows as CapabilityMarketValueRows } from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export { valueInputError } from '@capabilities/event-watch/ui'
export type { MarketValueWriteClient } from '@capabilities/event-watch/ui'

export function MarketValueRows(props: Parameters<typeof CapabilityMarketValueRows>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketValueRows {...props} /></CalendarTextProvider>
}
