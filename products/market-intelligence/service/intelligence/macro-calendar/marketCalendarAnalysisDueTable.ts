/** 产品旧路径转发壳（2026-12-20）：日历发布分析待跑表已迁入 `capabilities/event-watch/macro-calendar/`。 */
export {
  createMarketCalendarAnalysisDueTable, decideDueAction, decideReviewAction, eventKeyOfReleaseKey,
  isMarketCalendarAnalysisBudgetSkipReason, marketCalendarAnalysisBudgetSkipReasons,
  marketCalendarAnalysisDuePolicy, marketCalendarAnalysisDueStatuses, marketCalendarAnalysisPhases,
  marketCalendarAnalysisReleaseKey, marketCalendarAnalysisSkipReasons, marketCalendarAnalysisTriggerBasisKeys,
  type DueDecision, type MarketCalendarAnalysisBudgetSkipReason, type MarketCalendarAnalysisDueRow,
  type MarketCalendarAnalysisDueStatus, type MarketCalendarAnalysisDueTable, type MarketCalendarAnalysisPhase,
  type MarketCalendarAnalysisSkipReason, type MarketCalendarAnalysisTriggerBasis
} from '@capabilities/event-watch'
