export const agentPermissionModes = ['default', 'acceptEdits', 'bypassPermissions', 'plan'] as const
export type AgentPermissionMode = (typeof agentPermissionModes)[number]
