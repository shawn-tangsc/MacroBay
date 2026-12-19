/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import { useDashboardEconomicCalendar as useCapabilityDashboardEconomicCalendar } from '@capabilities/event-watch/ui'
import { useDataChangeRevision } from './useDataChangeRevision'
import type { MacroEconomicCalendarClient } from '../../features/macro/economic-calendar'

type Input = {
  client: Pick<MacroEconomicCalendarClient, 'queryMonth'>
  now: () => Date
}

export function useDashboardEconomicCalendar({ client, now }: Input): ReturnType<typeof useCapabilityDashboardEconomicCalendar> {
  const revision = useDataChangeRevision({ panel: 'economic-calendar' })
  return useCapabilityDashboardEconomicCalendar({ client, now, revision })
}
