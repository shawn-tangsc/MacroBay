import type { BrowserWindow, IpcMain } from 'electron'

import { IpcChannels } from '@platform/desktop/ipc/channels.ts'
import { postGenerationRunner } from './bypassEmbedPostGenerationRunner.ts'
import { clampRectToWindow, isUsableBoundsRect, isUsableRect, type BypassEmbedHost, type BypassEmbedRect } from '@platform/desktop/main/bypassEmbed/bypassEmbedHost.ts'

/**
 * Owner: platform/ai/agent/frameworks/dsh。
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
    // 这里允许 0：0×0 是「这一页被隐藏了」，主进程据此把视图收起来。
    if (!isUsableBoundsRect(rect)) return undefined
    host.setBounds(rect)
    return undefined
  })

  ipcMain.handle(IpcChannels.bypassEmbedDetach, (event) => {
    hostOrThrow(event).detach()
    return undefined
  })

  ipcMain.handle(IpcChannels.bypassEmbedStatus, (event) => hostOrThrow(event).status())

  // 生成帖子：产品侧注册了 runner 就转发；没注册如实回「未接线」，不假装跑过。
  ipcMain.handle(IpcChannels.bypassEmbedPostGeneration, async (event) => {
    hostOrThrow(event)
    const runner = postGenerationRunner()
    if (runner === undefined) return { ok: false, step: 'unavailable', detail: '生成帖子未接线', seconds: 0 }
    return await runner()
  })

  // 聚焦模式：一条消息一个意思（不折进 setBounds）。幂等由内核保证。
  ipcMain.handle(IpcChannels.bypassEmbedFocus, async (event, payload: unknown) => {
    const host = hostOrThrow(event)
    const focused = (payload as { focused?: unknown } | null)?.focused
    if (typeof focused !== 'boolean') return { status: 'failed: invalid-payload' }
    return await host.focus(focused)
  })
}
