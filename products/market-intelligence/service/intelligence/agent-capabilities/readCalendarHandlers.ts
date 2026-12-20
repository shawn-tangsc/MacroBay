/** 产品旧路径转发壳（2026-12-20）：日历读 handler 已迁入 `capabilities/event-watch/tools/`。 */
import {
  handleGetCalendarState as handleCapabilityGetCalendarState,
  handleQueryMacroCalendar as handleCapabilityQueryMacroCalendar,
  type ReadCalendarHandlerDeps
} from '@capabilities/event-watch'
import type { ReadHandlerDeps } from './readHandlerContracts'

function calendarDepsOf(deps: ReadHandlerDeps): ReadCalendarHandlerDeps {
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
