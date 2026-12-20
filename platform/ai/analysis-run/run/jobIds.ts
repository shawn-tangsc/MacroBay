import { jobDefinitionIdOf } from '@platform/jobs/contracts/jobIds'

/**
 * 分析运行作业的 id 后缀表（平台不认识产品命名空间：节点 id 由装配方用 namespace 拼出）。
 *
 * 迁移期值的后缀与既有产品作业一致；产品 manifest 与运行器注册都读同一份后缀，避免两处漂移。
 */
export const ANALYSIS_RUN_JOB_SUFFIXES = Object.freeze({
  freezeSnapshot: 'freezeMarketAnalysisSnapshot',
  run: 'runMarketAnalysis',
  verifyPredictions: 'verifyMarketAnalysisPredictions',
  sessionSlots: 'analysisSessionSlots',
  recoverRuns: 'recoverMarketAnalysisRuns',
  sweepStalledRuns: 'sweepStalledAnalysisRuns',
  dailyMacro: 'dailyMacroAnalysis'
} as const)

export type AnalysisRunJobKey = keyof typeof ANALYSIS_RUN_JOB_SUFFIXES

export function analysisRunJobIdOf(namespace: string, key: AnalysisRunJobKey): string {
  return jobDefinitionIdOf(namespace, ANALYSIS_RUN_JOB_SUFFIXES[key])
}

export function analysisRunJobIds(namespace: string): Readonly<Record<AnalysisRunJobKey, string>> {
  return Object.freeze({
    freezeSnapshot: analysisRunJobIdOf(namespace, 'freezeSnapshot'),
    run: analysisRunJobIdOf(namespace, 'run'),
    verifyPredictions: analysisRunJobIdOf(namespace, 'verifyPredictions'),
    sessionSlots: analysisRunJobIdOf(namespace, 'sessionSlots'),
    recoverRuns: analysisRunJobIdOf(namespace, 'recoverRuns'),
    sweepStalledRuns: analysisRunJobIdOf(namespace, 'sweepStalledRuns'),
    dailyMacro: analysisRunJobIdOf(namespace, 'dailyMacro')
  })
}
