import type { AgentTaskHandle } from '@platform/agent-hall/ai/agentTaskHandle'

const handles = new Map<string, AgentTaskHandle>()

export function registerAnalysisRunTaskHandle(runId: string, handle: AgentTaskHandle): void {
  handles.set(runId, handle)
}

export function takeAnalysisRunTaskHandle(runId: string): AgentTaskHandle | undefined {
  const handle = handles.get(runId)
  if (handle === undefined) return undefined
  handles.delete(runId)
  return handle
}

export function clearAnalysisRunTaskHandlesForTests(): void {
  handles.clear()
}
