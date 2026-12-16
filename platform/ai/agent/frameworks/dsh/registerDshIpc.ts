import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'
import { postGenerationRunner } from './dshPostGenerationRunner.ts'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
 *
 * 这里只剩「生成帖子」一条 IPC：调用方是产品页面，与窗口宿主无关，独立窗口批保留。
 * 受保护接缝提醒：`channels.ts` / `preload/index.ts` / `app.ts` 的改动必须在提交说明里给前后 IPC 面对照。
 */
export function registerDshIpc(
  ipcMain: Pick<IpcMain, 'handle'>,
  input: {
    getMainWindow: () => BrowserWindow | null
  }
): void {
  const assertMainWindow = (event: { sender: Electron.WebContents }): void => {
    const window = input.getMainWindow()
    if (window === null || event.sender !== window.webContents) throw new Error('dsh-main-window-only')
  }

  // 生成帖子：产品侧注册了 runner 就转发；没注册如实回「未接线」，不假装跑过。
  ipcMain.handle(IpcChannels.agentPostGeneration, async (event) => {
    assertMainWindow(event)
    const runner = postGenerationRunner()
    if (runner === undefined) return { ok: false, step: 'unavailable', detail: '生成帖子未接线', seconds: 0 }
    return await runner()
  })
}
