/** 转发壳（2026-12-19）：已搬进 `capabilities/event-watch/macro-calendar/`。 */
export {
  calendarRevisionRetentionPolicy,
  ensureCalendarRevisionArchiveTable,
  inspectCalendarRevisionArchives,
  readArchivedRevisions,
  runCalendarRevisionRetention
} from '@capabilities/event-watch'
export type {
  CalendarRevisionArchiveDeps,
  CalendarRevisionArchiveIo,
  CalendarRevisionRetentionFailure,
  CalendarRevisionRetentionReport
} from '@capabilities/event-watch'
