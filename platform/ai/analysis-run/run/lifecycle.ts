import { beginAgentTask } from '@platform/agent-hall/ai/agentTaskHandle'
import type { AnalysisRun } from '../contracts/analysisRun'
import { inAuthorConversationLane } from './authorLane'
import { registerAnalysisRunTaskHandle } from './taskHandles'

export type AnalysisRunLogRow = Readonly<{
  actorKey: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId: string | null
  detailRef: Readonly<Record<string, unknown>>
}>

/**
 * 认领一条运行；若仓库给了日志行，同一事务里开殿动作句柄并登记终态收口。
 * 认领成功后才调用 `onBeginActivity`（排在车道之后，见调用方）。
 */
export function claimAnalysisRun<TRun extends AnalysisRun>(input: Readonly<{
  run: TRun
  startedAt: string
  claimRun: (id: string, startedAt: string, onClaimed?: () => void) => boolean
  runLogRowFor?: (runId: string, status: 'running') => AnalysisRunLogRow | undefined
  onBeginActivity?: (run: TRun) => void
}>): boolean {
  const claimed = input.claimRun(input.run.id, input.startedAt, () => {
    const row = input.runLogRowFor?.(input.run.id, 'running')
    if (row === undefined) return
    const handle = beginAgentTask({
      actorId: row.actorKey,
      workKey: row.workKey,
      titleKey: row.titleKey,
      goal: '',
      ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
      ...(row.moduleId === null ? {} : { moduleId: row.moduleId }),
      detailRef: row.detailRef,
      occurredAt: input.startedAt,
      ...(row.payload === undefined ? {} : { payload: row.payload })
    })
    registerAnalysisRunTaskHandle(input.run.id, handle)
  })
  if (claimed) input.onBeginActivity?.(input.run)
  return claimed
}

export type AnalysisRunLifecycleInput = Readonly<{
  analysisRunId: string
  signal?: AbortSignal
  significanceSignals?: readonly unknown[]
}>

/** 平台持有的运行外壳：读运行 → 解析作者 → 作者会话车道上执行 runClaimed。 */
export async function runAnalysisLifecycle<TRun extends AnalysisRun, TAuthor, TResult>(input: AnalysisRunLifecycleInput, hooks: Readonly<{
  getRun: (id: string) => TRun | undefined
  authorFor?: (run: TRun) => TAuthor | undefined
  runClaimed: (input: AnalysisRunLifecycleInput, run: TRun, author: TAuthor | undefined, laneHeld: boolean) => Promise<TResult>
  missingRunResult: (runId: string) => TResult
}>): Promise<TResult> {
  const run = hooks.getRun(input.analysisRunId)
  if (run === undefined) return hooks.missingRunResult(input.analysisRunId)
  const author = hooks.authorFor?.(run)
  return inAuthorConversationLane(author, run.id, (laneHeld) => hooks.runClaimed(input, run, author, laneHeld))
}
