/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/calendar-page/`。 */
import type { ReactElement } from 'react'
import {
  CalendarClientsProvider, CalendarTextProvider,
  renderSelectedCalendarEventBody as renderCapabilitySelectedCalendarEventBody
} from '@capabilities/event-watch/ui'
import { useProductTextKey } from '../../shared/i18n/productTextKey'
import { macroEconomicCalendarClient } from '../../shared/ipc/macroEconomicCalendarClient'
import { marketCalendarClient } from '../../shared/ipc/marketCalendarClient'

type Input = Parameters<typeof renderCapabilitySelectedCalendarEventBody>[0]

function SelectedCalendarEventBodyShell({ input }: { input: Input }): ReactElement {
  const resolveText = useProductTextKey()
  return <CalendarClientsProvider macro={macroEconomicCalendarClient} market={marketCalendarClient}>
    <CalendarTextProvider resolveText={resolveText}>{renderCapabilitySelectedCalendarEventBody(input)}</CalendarTextProvider>
  </CalendarClientsProvider>
}

export function renderSelectedCalendarEventBody(input: Input): ReactElement {
  return <SelectedCalendarEventBodyShell input={input} />
}
