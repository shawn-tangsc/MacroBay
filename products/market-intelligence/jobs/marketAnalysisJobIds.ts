/**
 * 产品装配：分析运行作业 id 的后缀归平台 `run/jobIds`，这里只注入本产品命名空间，
 * 保持既有导出名与 id 字符串不变。
 */
import { analysisRunJobIds } from '@platform/ai/analysis-run/run/jobIds'
import { DAILY_MACRO_ANALYSIS_JOB } from '@capabilities/macro-research'

const ids = analysisRunJobIds('market-intelligence')

export const FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB = ids.freezeSnapshot
export const RUN_MARKET_ANALYSIS_JOB = ids.run
export const VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB = ids.verifyPredictions
export const ANALYSIS_SESSION_SLOTS_JOB = ids.sessionSlots
export const RECOVER_MARKET_ANALYSIS_RUNS_JOB = ids.recoverRuns
export const SWEEP_STALLED_ANALYSIS_RUNS_JOB = ids.sweepStalledRuns
/** 每日兜底（用户 2026-12-08）：一天一次，22:15Z 到点后放行；作业 id 归能力包声明。 */
export { DAILY_MACRO_ANALYSIS_JOB }

export const MARKET_ANALYSIS_JOB_IDS = [
  FREEZE_MARKET_ANALYSIS_SNAPSHOT_JOB, RUN_MARKET_ANALYSIS_JOB,
  VERIFY_MARKET_ANALYSIS_PREDICTIONS_JOB, ANALYSIS_SESSION_SLOTS_JOB, RECOVER_MARKET_ANALYSIS_RUNS_JOB,
  SWEEP_STALLED_ANALYSIS_RUNS_JOB, DAILY_MACRO_ANALYSIS_JOB
] as const
