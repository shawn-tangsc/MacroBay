import type { AnalysisRun } from '../contracts/analysisRun'

export type AnalysisOrchestratorResult = Readonly<{
  /** `stale`/`skipped`（2026-12-20）：正常结束但没有产出——不是失败，不发失败通知。 */
  status: 'succeeded' | 'failed' | 'invalid-output' | 'cancelled' | 'stale' | 'skipped'
  errorCode?: string
}>

export type RunTerminationDeps<TRun extends AnalysisRun = AnalysisRun> = Readonly<{
  repository: Readonly<{
    updateRunStatus: (input: { id: string; status: AnalysisRun['status']; completedAt?: string; failureCode?: string; failureDetailCode?: string }) => boolean
    getRun: (id: string) => TRun | undefined
    listRuns?: () => readonly TRun[]
  }>
  now: () => string
  /** 读者自己点的触发键：失败要走 0′ 通知，而不是节流通知。 */
  isGateExempt: (triggerKey: string) => boolean
  /** 触发键 → 线名（只用于节流通知分组）。 */
  runLineOf: (triggerKey: string) => string
  /** 由当前实现判定是否发节流通知（形状由能力决定，平台只转手）。 */
  decideNotice: (input: Readonly<{ runs: readonly TRun[]; line: string }>) => unknown
  notifyManualFailure?: (input: Readonly<{
    runId: string
    analysisKind: string
    failureCode: string
    failureDetailCode: string
    occurredAt: string
  }>) => Promise<void>
  notifyAnalysisNotice?: (input: Readonly<{ decision: unknown; occurredAt: string }>) => Promise<void>
  cancelledCode: string
}>

export function createRunTermination<TRun extends AnalysisRun = AnalysisRun>(deps: RunTerminationDeps<TRun>): Readonly<{
  cancel: (id: string) => AnalysisOrchestratorResult
  fail: (id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode?: string) => Promise<AnalysisOrchestratorResult>
  announceRunOutcome: (triggerKey: string) => Promise<void>
}> {
  async function announceRunOutcome(triggerKey: string): Promise<void> {
    if (!deps.notifyAnalysisNotice || !deps.repository.listRuns) return
    try {
      const decision = deps.decideNotice({ runs: deps.repository.listRuns(), line: deps.runLineOf(triggerKey) })
      if (typeof decision === 'object' && decision !== null && (decision as { kind?: unknown }).kind === 'none') return
      await deps.notifyAnalysisNotice({ decision, occurredAt: deps.now() })
    } catch {
      // 通知是记录的补充，不许把已结束的运行变成失败。
    }
  }

  function cancel(id: string): AnalysisOrchestratorResult {
    deps.repository.updateRunStatus({ id, status: 'cancelled', completedAt: deps.now(), failureCode: deps.cancelledCode })
    return { status: 'cancelled', errorCode: deps.cancelledCode }
  }

  async function fail(id: string, status: 'failed' | 'invalid-output', errorCode: string, failureDetailCode = errorCode): Promise<AnalysisOrchestratorResult> {
    const completedAt = deps.now()
    deps.repository.updateRunStatus({ id, status, completedAt, failureCode: errorCode, failureDetailCode })
    const run = deps.repository.getRun(id)
    if (run && deps.isGateExempt(run.triggerKey)) {
      await deps.notifyManualFailure?.({ runId: id, analysisKind: run.analysisKind, failureCode: errorCode, failureDetailCode, occurredAt: completedAt })
    } else if (run) {
      await announceRunOutcome(run.triggerKey)
    }
    return { status, errorCode }
  }

  return { cancel, fail, announceRunOutcome }
}
