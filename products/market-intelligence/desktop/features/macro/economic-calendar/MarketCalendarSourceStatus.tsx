/** 转发壳（2026-12-20）：日历来源状态已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import {
  CalendarSourceStatusInfo as CapabilityCalendarSourceStatusInfo,
  CalendarTextProvider,
  MarketCalendarSourceStatus as CapabilityMarketCalendarSourceStatus,
  calendarSourceStatusFragments,
  type CalendarSourceStatusFragments
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../../shared/i18n/productTextKey'

export { calendarSourceStatusFragments }
export type { CalendarSourceStatusFragments }

export function MarketCalendarSourceStatus(props: Parameters<typeof CapabilityMarketCalendarSourceStatus>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityMarketCalendarSourceStatus {...props} /></CalendarTextProvider>
}

export function CalendarSourceStatusInfo(props: Parameters<typeof CapabilityCalendarSourceStatusInfo>[0]) {
  const resolveText = useProductTextKey()
  return <CalendarTextProvider resolveText={resolveText}><CapabilityCalendarSourceStatusInfo {...props} /></CalendarTextProvider>
}
