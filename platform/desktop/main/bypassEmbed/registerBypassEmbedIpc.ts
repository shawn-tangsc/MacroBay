import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import { clampRectToWindow, isUsableRect, type BypassEmbedHost, type BypassEmbedRect } from './bypassEmbedHost'

/**
 * Owner: platform/desktop/main/bypassEmbed。
 *
 * 旁路的 IPC 面：五条，全部只服务这一个页面，**不碰现有 AI 的任何通道**。
 * 受保护接缝提醒：`channels.ts` / `preload/index.ts` / `app.ts` 的改动必须在提交说明里给前后 IPC 面对照。
 *
 * 两条自我约束：
 *  - 只接受主窗发来的消息（旁路视图只挂主窗），别的窗口发来一律拒绝；
 *  - 矩形一律夹到窗口内容区，负坐标/超宽不会把视图画到页头或侧栏上。
 */

export type BypassEmbedIpcHandlers = {
  attach: (rect: BypassEmbedRect) => Promise<unknown>
  setBounds: (rect: BypassEmbedRect) => void
  detach: () => void
  retry: (rect: BypassEmbedRect) => Promise<unknown>
  status: () => unknown
}

export function registerBypassEmbedIpc(
  ipcMain: Pick<IpcMain, 'handle' | 'on'>,
  input: {
    getMainWindow: () => BrowserWindow | null
    /** 拿到 host 才算「这个窗口有旁路」；为 null 时所有调用都拒绝，而不是假装成功。 */
    getHost: () => BypassEmbedHost | null
  }
): void {
  const hostOrThrow = (event: { sender: Electron.WebContents }): BypassEmbedHost => {
    const window = input.getMainWindow()
    if (window === null || event.sender !== window.webContents) throw new Error('bypass-embed-main-window-only')
    const host = input.getHost()
    if (host === null) throw new Error('bypass-embed-unavailable')
    return host
  }

  const rectOrThrow = (value: unknown, window: BrowserWindow): BypassEmbedRect => {
    if (!isUsableRect(value)) throw new Error('bypass-embed-rect-invalid')
    const content = window.getContentBounds()
    return clampRectToWindow(value, { width: content.width, height: content.height })
  }

  ipcMain.handle(IpcChannels.bypassEmbedAttach, async (event, rect: unknown) => {
    const host = hostOrThrow(event)
    const window = input.getMainWindow()
    if (window === null) throw new Error('bypass-embed-main-window-only')
    return await host.attach(rectOrThrow(rect, window))
  })

  ipcMain.handle(IpcChannels.bypassEmbedRetry, async (event, rect: unknown) => {
    const host = hostOrThrow(event)
    const window = input.getMainWindow()
    if (window === null) throw new Error('bypass-embed-main-window-only')
    return await host.retry(rectOrThrow(rect, window))
  })

  ipcMain.handle(IpcChannels.bypassEmbedSetBounds, (event, rect: unknown) => {
    const host = hostOrThrow(event)
    const window = input.getMainWindow()
    if (window === null) return undefined
    if (!isUsableRect(rect)) return undefined
    host.setBounds(clampRectToWindow(rect, { width: window.getContentBounds().width, height: window.getContentBounds().height }))
    return undefined
  })

  ipcMain.handle(IpcChannels.bypassEmbedDetach, (event) => {
    hostOrThrow(event).detach()
    return undefined
  })

  ipcMain.handle(IpcChannels.bypassEmbedStatus, (event) => hostOrThrow(event).status())
}
