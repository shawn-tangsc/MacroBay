/**
 * event-watch 能力（丑牛 · 事件监听台）的公开入口。
 *
 * 迁移中（G11-2）：日历事件四件与 `ui/blsIcs` 已搬入；
 * `capability.manifest.ts` 与 lead agent 后补。UI 经渲染层入口 `@capabilities/event-watch/ui` 取，
 * 运行时入口不导出 `.tsx`/CSS（主进程与渲染层分开）。
 */
export {
  createMarketEventJsonStorage,
  createMarketEventStore,
  type MarketEventStorage
} from './application/marketEventStore'
export {
  officialCalendarFeedsAvailability,
  officialCalendarSourceIds,
  type CalendarOfficialFeedsAvailability,
  type OfficialCalendarFeedView
} from './application/officialCalendarAvailability'
export {
  createEmptyMarketEventState,
  normalizeMarketEvent,
  type EventMatch,
  type EventRelevanceKind,
  type IntelligenceTimelineFilter,
  type IntelligenceTimelineItem,
  type IntelligenceTimelinePage,
  type IntelligenceTimelineQuery,
  type MarketEventCategory,
  type MarketEventDirection,
  type MarketEventSourceTrust,
  type MarketEventState,
  type NormalizedMarketEvent,
  type NormalizedMarketEventImpact
} from './schema/marketEvent'
export {
  BLS_RELEASE_CALENDAR_CAVEAT,
  BLS_RELEASE_HOUR_UTC,
  BLS_RELEASE_MINUTE_UTC,
  resolveBlsReleaseTime
} from './adapters/metricParsers/blsReleaseCalendar'
export * from './contracts/calendarConsensus'
export * from './contracts/calendarEventMetricKeys'
export * from './contracts/calendarFactMetrics'
export * from './contracts/calendarReaderEnteredFacts'
export * from './contracts/economicCalendarQueryContracts'
export type { SafeMacroCalendarProviderView } from './contracts/macroCalendarProviderContracts'
export * from './contracts/macroCalendarReleaseIdentity'
export * from './contracts/marketCalendarEventContracts'
export * from './contracts/marketCalendarPageFieldContracts'
export * from './contracts/marketCalendarPageShape'
export * from './contracts/marketCalendarQueryContracts'
export * from './contracts/marketCalendarShapeDiagnostics'
export * from './contracts/marketCalendarSurprise'
export * from './contracts/marketCalendarWriteFailureContract'
export * from './schema/macroCalendarContracts'
export * from './schema/marketCalendarEventIdentity'
export * from './schema/marketCalendarPeriodKey'
export * from './schema/marketCalendarPeriodProvenance'
export * from './schema/narwhalReleaseContracts'
