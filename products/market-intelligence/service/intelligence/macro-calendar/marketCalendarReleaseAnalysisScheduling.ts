/** 产品旧路径转发壳（2026-12-20）：日历发布分析写入口已迁入 `capabilities/event-watch/macro-calendar/`。 */
export {
  decideReleaseAnalysisTrigger, releaseAnalysisTriggerPolicy, scheduleLandedReleaseAnalysis,
  scheduleReleaseAnalysisOnLanding, type LandedRelease, type LandedReleaseMeasure,
  type LandedReleaseScheduleReport, type ReleaseAnalysisScheduleOutcome, type ReleaseAnalysisTriggerDecision
} from '@capabilities/event-watch'
