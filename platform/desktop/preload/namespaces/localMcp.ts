import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'

/**
 * 本机 MCP 端点的渲染层入口：**三条，全部只服务设置页那一栏**。
 *
 * 令牌会经过这里（设置页要显示给用户复制）——它是**用户自己的本机令牌**，不是模型供应商凭据；
 * 仍然不进日志。页面不要在 console 里打印它。
 */
export function createLocalMcpNamespace(ipcRenderer: IpcRenderer) {
  return {
    status: () => ipcRenderer.invoke(IpcChannels.localMcpStatus),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke(IpcChannels.localMcpSetEnabled, enabled),
    resetToken: () => ipcRenderer.invoke(IpcChannels.localMcpResetToken)
  }
}
