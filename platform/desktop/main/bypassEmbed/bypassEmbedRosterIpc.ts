import type { IpcMain } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import type {
  ApplyRosterOutcome,
  RoleResetOutcome
} from './bypassEmbedDsBotStartupOnce'

/**
 * 花名册角色（设置 › AI 角色）的 IPC 面：**四条**，全部只服务那一屏。
 *
 * 两条约束写进形状：
 *  - 界面拿不到 botId：列出来的行只有 roleId / 显示名 / 会话大小，写请求也只按 roleId 走；
 *  - 失败一律回具名结果，不抛裸错：读者要看到「哪一行、为什么」，不是整屏空白。
 */
export type BypassRoleRow = {
  roleId: string
  name: string
  /** 历史会话大小；`undefined` = 拿不到（界面写「未知」，不许写 0）。 */
  sessionBytes: number | undefined
}

export type BypassRolesSnapshot = {
  rows: readonly BypassRoleRow[]
  /** 与清单的差异条数；0 = 无需「应用」。 */
  pending: number
  failure?: { kind: string; detail: string }
}

export type BypassRolesPreview = {
  name: string
  /** 确认框里要写给读者看的新名字；与真正写进去的那个逐字相同（同一处算）。 */
  newName: string
  sessionBytes: number | undefined
}

export type BypassRosterIpcApi = {
  list: () => BypassRolesSnapshot
  previewReset: (roleId: string) => BypassRolesPreview | { failure: { kind: string; detail: string } }
  reset: (roleId: string) => Promise<RoleResetOutcome>
  apply: () => Promise<ApplyRosterOutcome>
}

function roleIdOf(payload: unknown): string {
  const roleId = (payload as { roleId?: unknown } | null)?.roleId
  if (typeof roleId !== 'string' || roleId.trim() === '') throw new Error('bypass-roles-role-required')
  return roleId.trim()
}

export function registerBypassRosterIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  api: BypassRosterIpcApi
): void {
  ipcMain.handle(IpcChannels.bypassRolesList, () => api.list())
  ipcMain.handle(IpcChannels.bypassRolesPreviewReset, (_event, payload: unknown) =>
    api.previewReset(roleIdOf(payload)))
  ipcMain.handle(IpcChannels.bypassRolesReset, async (_event, payload: unknown) =>
    await api.reset(roleIdOf(payload)))
  ipcMain.handle(IpcChannels.bypassRolesApply, async () => await api.apply())
}
