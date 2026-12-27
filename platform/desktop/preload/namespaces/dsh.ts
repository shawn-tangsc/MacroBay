import type { IpcRenderer } from 'electron'

import { IpcChannels } from '../../ipc/channels'

export type PostGenerationCandidateDeleteResult = Readonly<{
  ok: boolean
  code: 'discarded' | 'using' | 'gone' | 'expired' | 'failed' | 'not-wired'
  detail?: string
}>

/**
 * 殿里「生成帖子」按钮的 preload 入口（与窗口宿主形态无关，独立窗口批保留）。
 * 旧的 attach/setBounds/detach/retry/status/focus 六条已随嵌入宿主退休。
 */
export function createDshNamespace(ipcRenderer: IpcRenderer) {
  return {
    postGeneration: () =>
      ipcRenderer.invoke(IpcChannels.agentPostGeneration) as Promise<{
        ok: boolean
        code: 'handed' | 'busy' | 'empty' | 'scoring' | 'unreadable' | 'failed' | 'not-wired'
        detail?: string
      }>,
    /** 候选卡右键「生成帖子」：只传候选 id，返回固定语义码（§9.12）。 */
    postGenerationCandidate: (candidateId: string) =>
      ipcRenderer.invoke(IpcChannels.agentPostGenerationCandidate, { candidateId }) as Promise<{
        ok: boolean
        code: 'started' | 'gone' | 'expired' | 'unusable' | 'failed' | 'not-wired'
        detail?: string
      }>,
    /** 候选卡右键「删除」：只传候选 id，返回固定语义码（§9.53）。 */
    deletePostGenerationCandidate: (candidateId: string) =>
      ipcRenderer.invoke(IpcChannels.agentPostGenerationCandidateDelete, { candidateId }) as Promise<PostGenerationCandidateDeleteResult>
  }
}
