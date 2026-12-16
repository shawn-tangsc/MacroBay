export const agentPermissionModes = ['default', 'acceptEdits', 'bypassPermissions', 'plan'] as const
export type AgentPermissionMode = (typeof agentPermissionModes)[number]

export const DEFAULT_PERMISSION_MODE = 'default' satisfies AgentPermissionMode

export function isAgentPermissionMode(value: unknown): value is AgentPermissionMode {
  return typeof value === 'string' && (agentPermissionModes as readonly string[]).includes(value)
}

export function normalizePermissionMode(mode: string | undefined | null): AgentPermissionMode {
  return isAgentPermissionMode(mode) ? mode : DEFAULT_PERMISSION_MODE
}
