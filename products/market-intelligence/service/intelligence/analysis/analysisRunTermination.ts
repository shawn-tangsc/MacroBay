import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun } from '@capabilities/briefing/browser'
import {
  createRunTermination as createPlatformRunTermination,
  type AnalysisOrchestratorResult
} from '@platform/ai/analysis-run/run/termination'
import type { AnalysisManualFailure } from './analysisManualFailureNotifier'
import { analysisRunOutcomesOf, decideAnalysisFailureNotice, type AnalysisFailureNoticeDecision } from './analysisFailureNotices'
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
  return createPlatformRunTermination({
    repository: deps.repository,
    now: deps.now,
    isGateExempt,
    runLineOf: analysisRunLineOf,
    cancelledCode: MARKET_ANALYSIS_ERROR_CODES.cancelled,
    decideNotice: ({ runs, line }) => decideAnalysisFailureNotice({ runs: analysisRunOutcomesOf(runs), line: line as AnalysisRunLine }),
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
}
