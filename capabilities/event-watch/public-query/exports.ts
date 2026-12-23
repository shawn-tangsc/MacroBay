/** event-watch 域读口（2026-12-20 从产品 public-query 迁入）集中转出；根入口只加一行 `export *`。 */
export {
  latestPerEstimateIdentity,
  selectMacroCalendarAdmissions,
  type MacroCalendarAdmissionPolicy,
  type MacroCalendarAdmissionResult,
  type MacroCalendarAdmissionRow
} from './macroCalendarAdmission'
export {
  assembleMacroCalendarEventContext,
  coverageOf,
  isMacroCalendarEventContextQuery,
  macroCalendarEventContextPolicy,
  type MacroCalendarEventContextCaveat,
  type MacroCalendarEventContextCoverage,
  type MacroCalendarEventContextFact,
  type MacroCalendarEventContextQuery,
  type MacroCalendarEventContextResult
} from './macroCalendarEventContextQuery'
export {
  macroCalendarEventContextFromReads,
  type MacroCalendarEventContextReads
} from './macroCalendarEventContextAdapter'
export {
  macroCalendarEventContextReaders,
  type MacroCalendarEventContextProjection,
  type MacroCalendarEventContextProjectionInput,
  type MacroCalendarEventContextQuerySources
} from './macroCalendarEventContextReaders'
export {
  marketAnalysisCalendarReadPolicy,
  readAnalysisCalendarMonth
} from './marketAnalysisCalendarReader'
export {
  createCalendarReadPort,
  type CalendarReadPort,
  type CalendarReadPortInput,
  type MacroEconomicCalendarQuery
} from './calendarReadPort'

export {
  createMacroReleaseRead,
  type MacroReleaseMonthReader,
  type MacroReleaseOfficialMonthReader,
  type MacroReleaseReadDeps
} from './macroReleaseReadPort'
export {
  buildOfficialPublishedAtLookup,
  type MacroReleaseMarketConsensusReader,
  type OfficialPublishedAtLookup
} from '../macro-calendar/macroReleaseRowBuilder'
