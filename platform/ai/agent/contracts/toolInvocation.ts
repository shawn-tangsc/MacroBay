/** One tool call the model made during a turn, as reported to callers of either agent runtime. */
export type AgentRuntimeToolInvocation = {
  toolCallId: string
  toolName: string
  input?: unknown
  output?: unknown
  errorText?: string
}
