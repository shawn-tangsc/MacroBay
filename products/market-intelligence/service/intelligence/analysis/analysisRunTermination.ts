import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun } from '@capabilities/briefing/browser'
import {
  createRunTermination as createPlatformRunTermination,
  type AnalysisOrchestratorResult
} from '@platform/ai/analysis-run/run/termination'
import type { AnalysisManualFailure } from '@platform/ai/analysis-run/run/manualFailureNotifier'
import { analysisRunOutcomesOf, decideAnalysisFailureNotice, type AnalysisFailureNoticeDecision } from '@platform/ai/analysis-run/run/failureNotices'
import { analysisRunLineOf, isGateExempt, type AnalysisRunLine } from './analysisTriggerSourcePolicy'

export type { AnalysisOrchestratorResult }

export type RunTerminationDeps = Readonly<{
  repository: Readonly<{
    updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
    getRun: (id: string) => AnalysisRun | undefined
    listRuns?: () => readonly AnalysisRun[]
  }>
  now: () => string
  notifyManualFailure?: (input: Omit<AnalysisManualFailure, 'language'>) => Promise<void>
  notifyAnalysisNotice?: (input: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) => Promise<void>
}>

export function createRunTermination(deps: RunTerminationDeps): Readonly<{
  cancel: (id: string) => AnalysisOrchestratorResult
  fail: (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => Promise<AnalysisOrchestratorResult>
  announceRunOutcome: (triggerKey: string) => Promise<void>
}> {
  const platform = createPlatformRunTermination({
    repository: deps.repository,
    now: deps.now,
    isGateExempt,
    runLineOf: analysisRunLineOf,
    cancelledCode: MARKET_ANALYSIS_ERROR_CODES.cancelled,
    decideNotice: ({ runs, line }) => decideAnalysisFailureNotice({ runs: analysisRunOutcomesOf(runs, analysisRunLineOf), line: line as AnalysisRunLine }),
    ...(deps.notifyManualFailure === undefined
      ? {}
      : {
        notifyManualFailure: (input) => deps.notifyManualFailure!({
          runId: input.runId,
          analysisKind: input.analysisKind as AnalysisRun['analysisKind'],
          failureCode: input.failureCode,
          failureDetailCode: input.failureDetailCode,
          occurredAt: input.occurredAt
        })
      }),
    ...(deps.notifyAnalysisNotice === undefined
      ? {}
      : { notifyAnalysisNotice: (input) => deps.notifyAnalysisNotice!({ decision: input.decision as AnalysisFailureNoticeDecision, occurredAt: input.occurredAt }) })
  })
  /**
   * 2026-12-20 状态语义（架构师裁定）：`event-stale` 终态 `stale`；合法给分但低于进列表门槛是
   * `skipped`。两者都**不是失败**，不告警也不发失败通知；只有真失败走平台的 `fail`。
   */
  const nonFailureTerminalOf = (errorCode: string, detail: string | undefined): 'stale' | 'skipped' | undefined => {
    if (errorCode === MARKET_ANALYSIS_ERROR_CODES.eventStale) return 'stale'
    if (errorCode === MARKET_ANALYSIS_ERROR_CODES.newsScoreBelowThreshold
      && detail !== undefined && /^score=\d+$/u.test(detail)) return 'skipped'
    return undefined
  }
  return Object.freeze({
    cancel: platform.cancel,
    announceRunOutcome: platform.announceRunOutcome,
    fail: async (id, status, errorCode, failureDetailCode) => {
      const detail = failureDetailCode ?? errorCode
      const terminal = nonFailureTerminalOf(errorCode, detail)
      if (terminal === undefined) return platform.fail(id, status, errorCode, failureDetailCode)
      deps.repository.updateRunStatus({
        id, status: terminal, completedAt: deps.now(), failureCode: errorCode, failureDetailCode: detail
      })
      return { status: terminal, errorCode }
    }
  })
}
