/**
 * event-watch 公开入口的第二段（分析/日历读写/运行时装配的转出）：从 `index.ts` 抽出来保持入口体积只减不增，
 * 公开导出与原 `index.ts` 逐字等价（`index.ts` 用 `export *` 转出）。
 */
export {
  calendarBroadcastAttemptOf,
  calendarBroadcastRecordOf,
  createCalendarBroadcastReader,
  rendererBroadcastEntryOf,
  type CalendarBroadcastAttemptRecord,
  type CalendarBroadcastAttemptRow,
  type CalendarBroadcastListRow,
  type CalendarBroadcastReads,
  type CalendarBroadcastRecord,
  type CalendarBroadcastTier,
  type CalendarBroadcastTriggerMode,
  type RendererBroadcastEntry
} from './analysis/analysisTimelineBroadcast'
export { eventWatchAnalysisHookContributions } from './analysis/hooks'
export { dedupeCalendarEventLanguages, projectCalendarContext } from './analysis/calendarContextProjection'
export { eventWatchMacroCalendarOps, eventWatchOnSourceEnabledChanged, eventWatchRefreshSourceToggles, eventWatchSyncCalendarSchedules, getBlsApiCompatibilityProbe } from './application/eventWatchCalendarRuntime'
export {
  configureEventWatchRuntime,
  eventWatchRuntimeConfigured,
  type EventWatchPlatformPorts
} from './analysis/calendarSnapshot'
export { eventWatchCalendarCapabilities } from './tools/calendarCapabilities'
export {
  createMarketCalendarReadSurface,
  type MarketCalendarBinding,
  type MarketCalendarReadSurface
} from './macro-calendar/marketCalendarReadSurface'
export {
  calendarStateInputSchema,
  calendarStateOutputSchema,
  macroCalendarMonthInputSchema,
  macroCalendarMonthOutputSchema
} from './tools/calendarToolSchemas'
export {
  calendarWriteActionRules,
  operateMacroCalendarInputSchema,
  operateMacroCalendarOutputSchema
} from './tools/calendarWriteToolSchemas'
export { calendarEventNarrativeSectionLabels } from './analysis/calendarProfile'
