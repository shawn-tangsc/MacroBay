/**
 * 分析运行的分段句柄登记（A3b）：句柄在**分析编排**（`analysisOrchestrator.ts`，唯一允许调
 * `beginAgentTask` 的地方）里开，终态由仓库在 `commitSuccessfulAnalysis` / `updateRunStatus`
 * 的同一个事务里收口——两边要靠这个进程级登记碰头。
 *
 * 只放引用，不放状态机：句柄本身保证「同一条链只开一次 start、只写一次终态、重复调无害」。
 * 终态收口后立刻移除（不会跨运行残留）；用例清理用 `clearAnalysisRunTaskHandlesForTests`。
 */
import type { AgentTaskHandle } from '@platform/agent-hall/ai/agentTaskHandle'

const handles = new Map<string, AgentTaskHandle>()

export function registerAnalysisRunTaskHandle(runId: string, handle: AgentTaskHandle): void {
  handles.set(runId, handle)
}

/** 取走并删除：一条运行只收口一次。 */
export function takeAnalysisRunTaskHandle(runId: string): AgentTaskHandle | undefined {
  const handle = handles.get(runId)
  if (handle === undefined) return undefined
  handles.delete(runId)
  return handle
}

export function clearAnalysisRunTaskHandlesForTests(): void {
  handles.clear()
}
