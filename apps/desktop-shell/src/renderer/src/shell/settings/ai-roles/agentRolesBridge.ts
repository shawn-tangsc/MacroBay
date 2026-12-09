import type { AppLanguage } from '@platform/settings/schema/appSettings'

/** 这一屏要的四条能力；`null` = 桥不在（按「能力未接通」渲染，不给假按钮）。 */
export type AgentRolesBridge = {
  list: () => Promise<{
    rows: readonly { roleId: string; name: string; sessionBytes: number | undefined }[]
    pending: number
    failure?: { kind: string; detail: string }
  }>
  previewReset: (roleId: string) => Promise<
    { name: string; newName: string; sessionBytes: number | undefined } | { failure: { kind: string; detail: string } }
  >
  reset: (roleId: string) => Promise<{
    roleId: string
    renamedTo?: string
    createdBotId?: string
    failed?: { stage: 'rename' | 'create' | 'avatar'; detail: string }
    failure?: { kind: string; detail: string }
  }>
  apply: () => Promise<{
    retired: number
    created: number
    failure?: { kind: string; detail: string }
  }>
}

/**
 * 从 preload 取桥。取不到就返回 `null`——这一屏必须能把「改不了」画成一个明确状态，
 * 而不是画一个点了没反应的按钮。
 */
export function readAgentRolesBridge(): AgentRolesBridge | null {
  const bridge = (window as unknown as { platform?: { bypassRoles?: AgentRolesBridge } }).platform?.bypassRoles
  return bridge ?? null
}

export type AgentRoleRow = { roleId: string; name: string; sessionBytes: number | undefined }

export type AgentRolesViewState =
  | { status: 'loading' }
  | { status: 'not-wired' }
  | { status: 'error' }
  | { status: 'ready'; rows: readonly AgentRoleRow[]; pending: number }

export type AgentRolesLanguage = AppLanguage
