/** 产品旧路径转发壳（2026-12-20）：日历发布分析扫描作业已迁入 `capabilities/event-watch/macro-calendar/`。 */
export {
  MARKET_CALENDAR_ANALYSIS_SCAN_INTERVAL_MS, calendarReleaseAnalysisScanDefinition,
  registerCalendarReleaseAnalysisScanFromRuntime, registerCalendarReleaseAnalysisScanHandler,
  scanMarketCalendarReleaseAnalysis, type CalendarReleaseAnalysisEnqueue,
  type CalendarReleaseAnalysisEnqueueOutcome, type CalendarReleaseAnalysisRunOutcome,
  type CalendarReleaseAnalysisScanSummary
} from '@capabilities/event-watch'
