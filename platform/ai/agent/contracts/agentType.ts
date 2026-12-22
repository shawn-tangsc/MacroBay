export const agentTypes = ['claude-code'] as const
export type AgentType = (typeof agentTypes)[number]

export type UniqueModelId = string
