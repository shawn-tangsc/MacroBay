import type { ReadHandlerDeps } from './readHandlerContracts'

export type { ReadHandlerDeps } from './readHandlerContracts'
import {
  handleGetCalendarState as handleCapabilityGetCalendarState,
  handleQueryMacroCalendar as handleCapabilityQueryMacroCalendar
} from '@capabilities/event-watch'

function calendarDepsOf(deps: ReadHandlerDeps) {
  return {
    getAppLanguage: deps.getAppLanguage,
    macroCalendarOps: deps.macroCalendarOps,
    intelligenceModule: { publicQueryService: deps.intelligenceModule.publicQueryService }
  }
}

export function handleQueryMacroCalendar(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityQueryMacroCalendar(input, calendarDepsOf(deps))
}

export function handleGetCalendarState(input: unknown, deps: ReadHandlerDeps): Promise<unknown> {
  return handleCapabilityGetCalendarState(input, calendarDepsOf(deps))
}

/**
 * One month, two calendars.
 *
 * The month view has always drawn official releases ([secret]/Fed/BEA) and the market calendar (0xRouter)
 * side by side. The agent tool must answer from both: a month whose only scheduled events come from
 * the market provider must not read as "nothing planned". Each side keeps its own envelope under
 * `official` / `market`, and `events` is the merged, source-tagged view.
 */
