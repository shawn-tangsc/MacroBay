/** 转发壳（2026-12-20）：日历域 UI 已搬进 `capabilities/event-watch/ui/economic-calendar/`。 */
import { DivisionBackfillAction as CapabilityDivisionBackfillAction } from '@capabilities/event-watch/ui'
import { macroEconomicCalendarClient } from '../../../shared/ipc/macroEconomicCalendarClient'

export function DivisionBackfillAction(props: Parameters<typeof CapabilityDivisionBackfillAction>[0]) {
  return <CapabilityDivisionBackfillAction {...props} client={props.client ?? macroEconomicCalendarClient} />
}
