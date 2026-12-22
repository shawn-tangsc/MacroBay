import type { IpcMain, IpcMainInvokeEvent } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels'
import type { AgentWindowController } from './agentWindowController'

/**
 * 独立 Agent 窗口的三条 IPC：open / status / retry。
 *
 * 只接受主窗发来的调用（入口是主窗里的全局浮钮）；别的窗口发来一律拒绝。
 * 状态**不带 url**（url 里有一次性 token，只留在主进程内存里）。
 */
export function registerAgentWindowIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  input: {
    controller: AgentWindowController
    getMainWindow: () => { webContents: Electron.WebContents } | null
  }
): void {
  const assertMainWindow = (event: IpcMainInvokeEvent): void => {
    const main = input.getMainWindow()
    if (main === null || event.sender !== main.webContents) throw new Error('agent-window-main-window-only')
  }
  ipcMain.handle(IpcChannels.agentWindowOpen, async (event) => {
    assertMainWindow(event)
    return await input.controller.open()
  })
  ipcMain.handle(IpcChannels.agentWindowStatus, (event) => {
    assertMainWindow(event)
    return input.controller.status()
  })
  ipcMain.handle(IpcChannels.agentWindowRetry, async (event) => {
    assertMainWindow(event)
    return await input.controller.retry()
  })
}
