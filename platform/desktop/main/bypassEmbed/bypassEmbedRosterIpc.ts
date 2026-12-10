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
  /**
   * `roster` = 12 生肖（花名册计划里的角色）；`platform` = 祖师爷 / 小道童。
   * 2026-12-10 用户：这两只以前被排除在这屏之外，他以为它们“不存在”。
   * **字段名与渲染层读的完全一致**（`agentRolesBridge.ts` 读的就是 `group`）——
   * 名字漂移编译不报、用例也绿，界面只会表现为「分错组」，这是 12-07 那次教训的同形。
   */
  group: 'roster' | 'platform'
}

/**
 * 待应用的一条（2026-12-10 用户：不要只说「1 项」，要说清**是谁、变了什么**）。
 * `listed: false` = 它不在下面那 12 行里（祖师爷 / 小道童），界面要标一句「不在下方列表」。
 */
export type BypassPendingItem = {
  roleId: string
  name: string
  /** 变了什么；同一角色多项会合并成一条。 */
  changes: readonly ('instructions' | 'avatar' | 'capabilities' | 'tools' | 'create' | 'retire')[]
  listed: boolean
}

export type BypassRolesSnapshot = {
  rows: readonly BypassRoleRow[]
  /** 待应用明细；空数组 = 无需「应用」（界面整块不出现，不摆「0 项」）。 */
  pending: readonly BypassPendingItem[]
  /** 兼容旧界面：条数 == pending.length，新界面请用 pending 本身。 */
  pendingCount: number
  /**
   * 从「配置读不出来」恢复之后、第一次启动对账完成之前为 true（界面据此禁用「重置」）。
   * 对账完成必须是**别人调 `markRosterReconciled()`** 置 false——不由界面刷新或再点应用来解除。
   */
  reconciling: boolean
  failure?: { kind: string; detail: string }
}

export type BypassRolesPreview = {
  name: string
  /**
   * **已废弃**：重置在 2026-12-10 改成「停活 → 删掉旧 bot → 同名新建」，
   * 不再改名，所以没有「新名字」可预告。界面确认框请改成讲代价（会删除这只的会话），
   * 不要再读这个字段——它随时会消失。
   */
  newName?: string
  /** 会被一并删除的会话大小（确认框讲代价用）。 */
  sessionBytes: number | undefined
}

export type BypassRosterRebuildResult =
  | { ok: true; roles: number; unknownRoles: number }
  | { ok: false; failure: { kind: string; detail: string } }

export type BypassRosterIpcApi = {
  list: () => BypassRolesSnapshot
  /** 用代码里的清单重写配置文件：不删 bot、不删会话、不改人设（见 channels 注释）。 */
  rebuildConfig: () => Promise<BypassRosterRebuildResult>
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
  ipcMain.handle(IpcChannels.bypassRolesRebuildConfig, async () => await api.rebuildConfig())
}
