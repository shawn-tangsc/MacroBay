/**
 * 殿的 preload 命名空间（B1）：`window.platform.agentHall.*` 走平台自己的通道，不经 products.invoke。
 * 事件只发 `{ maxSeq }` / `{ revision }`，渲染层收到后自己拉增量；
 * 流水（§9.5）另有只读 `stream()` 与合并节流后的 `onStream`。
 */
import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'

export function createAgentHallNamespace(ipc: Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>) {
  return {
    projection: () => ipc.invoke(IpcChannels.agentHallProjection),
    list: (input?: unknown) => ipc.invoke(IpcChannels.agentHallList, input),
    detail: (workKey: string) => ipc.invoke(IpcChannels.agentHallDetail, { workKey }),
    activity: () => ipc.invoke(IpcChannels.agentHallActivity),
    statusSummary: () => ipc.invoke(IpcChannels.agentHallStatusSummary),
    completeness: (input?: { cutoff?: string }) => ipc.invoke(IpcChannels.agentHallCompleteness, input),
    stream: (input?: unknown) => ipc.invoke(IpcChannels.agentHallStream, input),
    copy: (input?: unknown) => ipc.invoke(IpcChannels.agentHallCopy, input),
    dshDailyUsage: (input?: unknown) => ipc.invoke(IpcChannels.agentHallDshDailyUsage, input),
    onAppended: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: unknown, payload: unknown): void => handler(payload)
      ipc.on(IpcChannels.agentHallAppended, listener)
      return () => ipc.removeListener(IpcChannels.agentHallAppended, listener)
    },
    onActivity: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: unknown, payload: unknown): void => handler(payload)
      ipc.on(IpcChannels.agentHallActivityEvent, listener)
      return () => ipc.removeListener(IpcChannels.agentHallActivityEvent, listener)
    },
    onStream: (handler: (payload: unknown) => void): (() => void) => {
      const listener = (_event: unknown, payload: unknown): void => handler(payload)
      ipc.on(IpcChannels.agentHallStreamEvent, listener)
      return () => ipc.removeListener(IpcChannels.agentHallStreamEvent, listener)
    }
  }
}
