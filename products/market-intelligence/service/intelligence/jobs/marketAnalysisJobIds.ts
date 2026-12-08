export const FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB = 'market-intelligence.freezeMarketAnalysisSnapshot'
export const RUN_MARKET_ANALYSIS_JOB = 'market-intelligence.runMarketAnalysis'
export const VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB = 'market-intelligence.verifyMarketAnalysisPredictions'
export const ANALYSIS_SESSION_SLOTS_JOB = 'market-intelligence.analysisSessionSlots'
export const RECOVER_MARKET_ANALYSIS_RUNS_JOB = 'market-intelligence.recoverMarketAnalysisRuns'
export const SWEEP_STALLED_ANALYSIS_RUNS_JOB = 'market-intelligence.sweepStalledAnalysisRuns'
/** 每日兜底（用户 2026-12-08）：一天一次，22:15Z 到点后放行。 */
export const DAILY_MACRO_ANALYSIS_JOB = 'market-intelligence.dailyMacroAnalysis'

export const MARKET_ANALYSIS_JOB_IDS = [
  FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RUN_MARKET_ANALYSIS_JOB,
  VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB,
  SWEEP_STALLED_ANALYSIS_RUNS_JOB, DAILY_MACRO_ANALYSIS_JOB
] as const
