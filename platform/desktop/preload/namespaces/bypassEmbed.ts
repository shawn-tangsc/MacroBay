import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'
import type { BypassEmbedRect, BypassEmbedStatus } from '../../main/bypassEmbed/bypassEmbedHost'

/**
 * 旁路（AI 直连页）的 preload 入口：**六条**，全部只服务这一页。
 * 第六���是 `focus`：抽屉里只显示会话时注入聚焦样式、关掉撤销（一条消息一个意思，
 * 不折进 setBounds——那个说的是"摆在哪"）。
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
    status: () => ipcRenderer.invoke(IpcChannels.bypassEmbedStatus) as Promise<BypassEmbedStatus>,
    /** 聚焦模式：true 注入（只留会话）、false 撤销。幂等；失败返回具名状态。 */
    focus: (focused: boolean) =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedFocus, { focused }) as Promise<{ status: string }>,
    /** 「测试群能力」：主进程跑完整条自测，回一行结果给按钮旁边显示。 */
    groupSelfTest: () =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedGroupSelfTest) as Promise<{ ok: boolean; step: string; detail: string; seconds: number }>,
    /** 「生成帖子」：从新闻库捞一条素材，走群任务运行时跑完一条新线（不改发帖旧链路）。 */
    postGeneration: () =>
      ipcRenderer.invoke(IpcChannels.bypassEmbedPostGeneration) as Promise<{ ok: boolean; detail: string; seconds: number }>
  }
}
