/**
 * 产品旧路径转发壳（2026-12-20）：日历事件上下文读数已迁入
 * `capabilities/event-watch/public-query/`；分析上下文投影仍属产品读模型，在这里注入。
 */
import {
  macroCalendarEventContextReaders as capabilityMacroCalendarEventContextReaders,
  type MacroCalendarEventContextQuerySources,
  type MacroCalendarEventContextReads
} from '@capabilities/event-watch'
import { projectMacroCalendar } from './marketAnalysisContextProjection'

export type { MacroCalendarEventContextQuerySources } from '@capabilities/event-watch'

export function macroCalendarEventContextReaders(
  service: MacroCalendarEventContextQuerySources
): MacroCalendarEventContextReads {
  return capabilityMacroCalendarEventContextReaders(service, { projectMacroCalendar })
}
