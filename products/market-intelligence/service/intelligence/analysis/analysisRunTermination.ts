import { MARKET_ANALYSIS_ERROR_CODES, type AnalysisRun } from '../../../contracts/marketAnalysisContracts'
import type { AnalysisManualFailure } from './analysisManualFailureNotifier'
import { analysisRunOutcomesOf, decideAnalysisFailureNotice, type AnalysisFailureNoticeDecision } from './analysisFailureNotices'
import { analysisRunLineOf, isGateExempt } from './analysisTriggerSourcePolicy'

/**
 * 一次运行**怎么结束**：写终态、必要时告诉读者、并把「这一次结束了」变成最多一条通知。
 *
 * 三段是同一条职责（运行收尾），所以放在一处：`cancel` 写取消、`fail` 写失败/输出不合法并按
 * 「是不是读者自己点的」决定叫不叫醒他、`announceRunOutcome` 把最近几次运行判成一条节流通知。
 * 它们只碰运行行、通知出口与判定函数，不碰提示词、快照或模型——那些在编排器里。
 *
 * 顺序与写入点是口径的一部分，别在这里调换：**先写终态行，再决定要不要通知**；通知失败不许
 * 把一次已经结束的运行变成另一次失败。
 */
export type AnalysisOrchestratorResult = Readonly<{
  status: 'succeeded' | 'failed' | 'invalid-output' | 'cancelled'
  errorCode?: string
}>

export type RunTerminationDeps = Readonly<{
  repository: Readonly<{
    updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
    getRun: (id: string) => AnalysisRun | undefined
    listRuns?: () => readonly AnalysisRun[]
  }>
  now: () => string
  /** 0′：读者自己点的那一次。 */
  notifyManualFailure?: (input: Omit<AnalysisManualFailure, 'language'>) => Promise<void>
  /** 三条节流通知（重复失败 / 放弃 / 恢复）；判定在 `analysisFailureNotices`，这里只负责叫它。 */
  notifyAnalysisNotice?: (input: Readonly<{ decision: AnalysisFailureNoticeDecision; occurredAt: string }>) => Promise<void>
}>

export function createRunTermination(deps: RunTerminationDeps): Readonly<{
  cancel: (id: string) => AnalysisOrchestratorResult
  fail: (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => Promise<AnalysisOrchestratorResult>
  announceRunOutcome: (triggerKey: string) => Promise<void>
}> {
  /** One place that turns "this run just ended" into at most one notice. */
  async function announceRunOutcome(triggerKey: string): Promise<void> {
    if (!deps.notifyAnalysisNotice || !deps.repository.listRuns) return
    try {
      const decision = decideAnalysisFailureNotice({
        runs: analysisRunOutcomesOf(deps.repository.listRuns()),
        line: analysisRunLineOf(triggerKey)
      })
      if (decision.kind === 'none') return
      await deps.notifyAnalysisNotice({ decision, occurredAt: deps.now() })
    } catch {
      // A notice is an addition to the record; it must never turn a finished run into a failure.
    }
  }

  function cancel(id: string): AnalysisOrchestratorResult {
    deps.repository.updateRunStatus({ id, status: 'cancelled', completedAt: deps.now(), failureCode: MARKET_ANALYSIS_ERROR_CODES.cancelled })
    return { status: 'cancelled', errorCode: MARKET_ANALYSIS_ERROR_CODES.cancelled }
  }

  async function fail(id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode = errorCode): Promise<AnalysisOrchestratorResult> {
    const completedAt = deps.now()
    deps.repository.updateRunStatus({ id, status, completedAt, failureCode: errorCode, failureDetailCode })
    // 0′: the reader asked for this run and is waiting for an answer. Only the manual keys reach
    // here; automatic failures are throttled by their own levels and must not wake the reader.
    const run = deps.repository.getRun(id)
    if (run && isGateExempt(run.triggerKey)) {
      await deps.notifyManualFailure?.({ runId: id, analysisKind: run.analysisKind, failureCode: errorCode, failureDetailCode, occurredAt: completedAt })
    } else if (run) {
      await announceRunOutcome(run.triggerKey)
    }
    return { status, errorCode }
  }

  return { cancel, fail, announceRunOutcome }
}
