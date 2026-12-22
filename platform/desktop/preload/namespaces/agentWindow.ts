import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import type { AgentWindowStatus } from '../../main/window/agentWindowController'

/**
 * 独立 Agent 窗口的 preload 入口：三条（open / status / retry）。
 * 只服务主窗里的全局浮钮；状态不回传 url。
 */
export function createAgentWindowNamespace(ipcRenderer: IpcRenderer) {
  return {
    open: () => ipcRenderer.invoke(IpcChannels.agentWindowOpen) as Promise<AgentWindowStatus>,
    status: () => ipcRenderer.invoke(IpcChannels.agentWindowStatus) as Promise<AgentWindowStatus>,
    retry: () => ipcRenderer.invoke(IpcChannels.agentWindowRetry) as Promise<AgentWindowStatus>
  }
}
