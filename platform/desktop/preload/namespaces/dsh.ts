import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'

/**
 * 殿里「生成帖子」按钮的 preload 入口（与窗口宿主形态无关，独立窗口批保留）。
 * 旧的 attach/setBounds/detach/retry/status/focus 六条已随嵌入宿主退休。
 */
export function createDshNamespace(ipcRenderer: IpcRenderer) {
  return {
    postGeneration: () =>
      ipcRenderer.invoke(IpcChannels.agentPostGeneration) as Promise<{
        ok: boolean
        code: 'handed' | 'busy' | 'empty' | 'unreadable' | 'failed' | 'not-wired'
        detail?: string
      }>
  }
}
