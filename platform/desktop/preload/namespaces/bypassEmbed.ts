import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import type { BypassEmbedRect, BypassEmbedStatus } from '../../main/bypassEmbed/bypassEmbedHost'

/**
 * 旁路（AI 直连页）的 preload 入口：五条，全部只服务这一页。
 *
 * 刻意**不回传 url**：那个地址里带着一次性 token。渲染层只需要「在哪块矩形里挂」和「现在什么状态」，
 * url 由主进程直接交给 `WebContentsView`，不经过渲染层，也就不可能被页面脚本读走。
 */
export function createBypassEmbedNamespace(ipcRenderer: IpcRenderer) {
  return {
    attach: (rect: BypassEmbedRect) =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedAttach, rect) as Promise<BypassEmbedStatus>,
    setBounds: (rect: BypassEmbedRect) =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedSetBounds, rect) as Promise<void>,
    detach: () => ipcRenderer.invoke(IpcChannels.bypassEmbedDetach) as Promise<void>,
    retry: (rect: BypassEmbedRect) =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedRetry, rect) as Promise<BypassEmbedStatus>,
    status: () => ipcRenderer.invoke(IpcChannels.bypassEmbedStatus) as Promise<BypassEmbedStatus>
  }
}
