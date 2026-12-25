import type { JobRuntime } from '@platform/jobs'

/**
 * 分析运行入队机制（平台）：把冻结作业排上去、等冻结边界、回报结果。
 *
 * 平台不认识具体能力/产品：冻结作业的 handler id、定义 id 前缀、归属、标题，
 * 以及「哪条运行算卡住」的判断，都由调用方通过 `job` / `isStalledRun` 传入。
 */
export const analysisRunEnqueuePolicy = Object.freeze({
  freezeObservationTimeoutMs: 45_000,
  inFlightStatuses: ['queued', 'running'] as const
})

export type AnalysisRunFreezeEnqueueOutcome =
  | Readonly<{ state: 'enqueued'; runId?: string }>
  /** 同一组已有排队/运行中的冻结：没再排第二条，也没失败。 */
  | Readonly<{ state: 'in-flight'; runId?: string }>
  /**
   * 冻结作业已经排上、但**在观察窗里还没结束**：它不是失败，作业可能只是慢。
   * 「还在跑」必须是一档自己的结果，界面才能说「正在准备，不用再点」。
   */
  | Readonly<{ state: 'preparing'; runId?: string }>
  /** 冻结没跑成：`errorCode` 是作业的 `lastError`（由端点按闭集映射）。 */
  | Readonly<{ state: 'failed'; errorCode: string }>

export type AnalysisRunFreezeEnqueueInput = Readonly<{
  /** 这次冻结落在哪条线上：由调用方传入。 */
  analysisKind: string
  eventGroupId: string
  triggerKey: string
  analysisPhase: string
  asOf: string
  /** 按条解读才有：主触发条目，会随载荷进冻结，写触发指针。 */
  triggeredItemId?: string
  /** 事件组触发时指定组内哪条事件是触发事件（快照与题面据此取事件事实）。 */
  triggeredEventKey?: string
  /** 读者重跑：原运行 id 与第几次（默认 null / 1，冻结载荷原样带到运行行）。 */
  retryOfRunId?: string | null
  attempt?: number
  moduleId?: string
}>

/** 冻结作业的领域绑定：定义 id 前缀、归属、标题与载荷的领域字段由调用方给。 */
export type AnalysisRunFreezeJobBinding = Readonly<{
  handlerId: string
  definitionIdPrefix: string
  titleOf: (input: Readonly<{ analysisPhase: string }>) => string
}>

export type AnalysisRunFreezeEnqueueDeps = Readonly<{
  jobRuntime: Pick<JobRuntime, 'enqueueDefinition' | 'waitForRunTerminal' | 'listRuns'>
  repository: Readonly<{
    listRuns: () => readonly { eventGroupId: string; status: string; id: string; queuedAt: string; startedAt: string | null }[]
  }>
  now: () => string
  job: AnalysisRunFreezeJobBinding
  /** 哪条运行算卡住（不会再动）：平台只问这个判断，不内置超时策略。 */
  isStalledRun: (
    run: Readonly<{ status: string; queuedAt: string; startedAt: string | null }>,
    now: string
  ) => boolean
}>

export function createAnalysisRunEnqueuer(
  deps: AnalysisRunFreezeEnqueueDeps
): (input: AnalysisRunFreezeEnqueueInput) => Promise<AnalysisRunFreezeEnqueueOutcome> {
  const pending = new Set<string>()
  return async function enqueueAnalysisRun(input: AnalysisRunFreezeEnqueueInput): Promise<AnalysisRunFreezeEnqueueOutcome> {
    const active = deps.jobRuntime.listRuns({
      handlerId: deps.job.handlerId, statuses: ['queued', 'running'],
      payload: { eventGroupId: input.eventGroupId }, limit: 1
    })
    // 卡住的运行不挡新人：它不会再动，挡着只会让读者点一次换回一句「正在解读」。
    const inFlightRun = deps.repository.listRuns()
      .find(run => run.eventGroupId === input.eventGroupId &&
        (analysisRunEnqueuePolicy.inFlightStatuses as readonly string[]).includes(run.status) &&
        !deps.isStalledRun({ status: run.status, queuedAt: run.queuedAt, startedAt: run.startedAt }, deps.now()))
    if (pending.has(input.eventGroupId) || active.length > 0 || inFlightRun) {
      return { state: 'in-flight', ...(inFlightRun ? { runId: inFlightRun.id } : {}) }
    }
    pending.add(input.eventGroupId)
    try {
      const job = await deps.jobRuntime.enqueueDefinition({
        id: `${deps.job.definitionIdPrefix}${input.eventGroupId}`,
        owner: 'platform',
        handlerId: deps.job.handlerId,
        title: deps.job.titleOf({ analysisPhase: input.analysisPhase }),
        trigger: { kind: 'manual' },
        payload: {
          eventGroupId: input.eventGroupId, triggerKey: input.triggerKey, analysisPhase: input.analysisPhase, asOf: input.asOf,
          analysisKind: input.analysisKind,
          ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
          ...(input.retryOfRunId === undefined || input.retryOfRunId === null ? {} : { retryOfRunId: input.retryOfRunId }),
          ...(input.attempt === undefined ? {} : { attempt: input.attempt }),
          ...(input.triggeredItemId ? { triggeredItemId: input.triggeredItemId } : {}),
          ...(input.triggeredEventKey === undefined || input.triggeredEventKey === '' ? {} : { triggeredEventKey: input.triggeredEventKey })
        }
      })
      // Observe the freeze boundary so pre-run query/storage errors cannot masquerade as queued work.
      const terminal = await deps.jobRuntime.waitForRunTerminal(job.id, { timeoutMs: analysisRunEnqueuePolicy.freezeObservationTimeoutMs })
      if (terminal.state !== 'terminal') return { state: 'preparing', runId: job.id }
      if (terminal.run.status !== 'completed') {
        return { state: 'failed', errorCode: terminal.run.lastError ?? 'analysis-initial-request-failed' }
      }
      const runId = typeof terminal.run.result === 'object' && terminal.run.result !== null
        ? (terminal.run.result as { analysisRunId?: unknown }).analysisRunId
        : undefined
      return { state: 'enqueued', ...(typeof runId === 'string' ? { runId } : {}) }
    } finally {
      pending.delete(input.eventGroupId)
    }
  }
}
