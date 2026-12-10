import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import type {
  ApplyRosterOutcome,
  RoleResetOutcome
} from '../../main/bypassEmbed/bypassEmbedDsBotStartupOnce'
import type {
  BypassRosterRebuildResult,
  BypassRolesPreview,
  BypassRolesSnapshot
} from '../../main/bypassEmbed/bypassEmbedRosterIpc'

/**
 * 花名册（DSH 角色）的 preload 入口：**四条**，只服务设置里的「AI 角色」那一屏。
 *
 * 刻意不回传 botId 到界面：名单里只出现 roleId 与显示名，写请求按 roleId 走——
 * 界面拿不到 botId，也就不可能把它拼进任何文案。
 */
export function createBypassRolesNamespace(ipcRenderer: IpcRenderer) {
  return {
    list: () => ipcRenderer.invoke(IpcChannels.bypassRolesList) as Promise<BypassRolesSnapshot>,
    /** 确认框里的「会改名为 <新名字>」与历史大小；只读，不改任何东西。 */
    previewReset: (roleId: string) =>
      ipcRenderer.invoke(IpcChannels.bypassRolesPreviewReset, { roleId }) as Promise<
        BypassRolesPreview | { failure: { kind: string; detail: string } }
      >,
    /** 改名 + 新建（不删）。只动这一只。 */
    reset: (roleId: string) =>
      ipcRenderer.invoke(IpcChannels.bypassRolesReset, { roleId }) as Promise<RoleResetOutcome>,
    /** 应用清单差异：建缺失 / 退役多余。 */
    apply: () => ipcRenderer.invoke(IpcChannels.bypassRolesApply) as Promise<ApplyRosterOutcome>,
    /**
     * 「角色配置读不出来」时的那条出路（2026-12-11）：用代码里的清单重写配置文件。
     * **不删 bot、不删会话、不改人设**；与 `apply` 的区别是它不执行任何删除。
     */
    rebuildConfig: () =>
      ipcRenderer.invoke(IpcChannels.bypassRolesRebuildConfig) as Promise<BypassRosterRebuildResult>
  }
}
