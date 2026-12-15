import type { BrowserWindow } from 'electron'

import type { AgentStoreState } from '@platform/ai/agent-platform/store/agentStore'
import { IpcChannels } from '../../ipc/channels'
import { createCoalescedBroadcast } from '../coalescedBroadcast'

/**
 * 智能体三条状态广播的**唯一出处**。
 *
 * 这三条原本在 `app.ts` 里各写一遍（`agentsStateChanged` 一处就写了 5 遍），于是「哪条状态走哪个通道」
 * 长在组合根上，读 `app.ts` 的人必须逐个记住。现在只在下面这张表里出现一次。
 *
 * 三条的区别不是命名问题，是**收件人不同**：
 *
 * | 通道 | 载的是什么 | 谁会用 |
 * |---|---|---|
 * | `agentsStateChanged` | 智能体/会话的完整状态（增删改之后） | 侧栏列表、会话头、工具栏 |
 * | `agentsRuntimeStateChanged` | 运行时快照（回合进行中的进度） | 正在跑的那一屏 |
 * | `agentsChannelRuntimeStateChanged` | 通道运行时快照 | 通道设置页 |
 *
 * 状态读法：**每次发送前现取窗口**。主窗可被销毁重建，持有旧引用会把事件发进死窗口，
 * 而那种失败在界面上表现为「状态一直不更新」，不报错。
 *
 * **前两条走合并层**（2026-12-09 卡顿）：`AgentSessionRuntimeService.emitChunk` 每来一个流式块就
 * `emitSnapshot()` 一次，订阅者随即把整份快照推给主窗——一个长回答有多少块就推多少次整包。
 * 现在合并成「每 200ms 至多一次尾包」：只合并推送，不合并事实；被合并掉的中间包不再补发
 * （它们是快照不是增量），尾包必达所以流式文字延迟 ≤200ms。
 * 通道运行时快照是低频事件（设置页看），保持直发。
 */
export type AgentBroadcastPorts = Readonly<{
  getMainWindow: () => BrowserWindow | null
  /** 观测出口：合并层的统计行（每 10 秒一条，带合并前的次数）。不传就不打。 */
  log?: (level: 'info', event: string, fields?: Record<string, unknown>) => void
}>

export type AgentBroadcasts = Readonly<{
  stateChanged: (state: AgentStoreState) => void
  runtimeStateChanged: (snapshot: unknown) => void
  channelRuntimeStateChanged: (snapshot: unknown) => void
}>

export function createAgentBroadcasts(ports: AgentBroadcastPorts): AgentBroadcasts {
  const { log } = ports
  const send = (channel: string, payload: unknown): void => {
    ports.getMainWindow()?.webContents.send(channel, payload)
  }
  const stats = log === undefined
    ? {}
    : { onStats: (entry: Parameters<typeof log>[2] & { channel: string }) => { log('info', 'agent.broadcast', { ...entry }) } }

  // 字节数只在发送时采样（每 5 秒最多一次）：量它本身要序列化整包。
  const measureBytes = (value: unknown): number => {
    try {
      return JSON.stringify(value)?.length ?? 0
    } catch {
      return 0
    }
  }

  const state = createCoalescedBroadcast<AgentStoreState>({
    channel: 'agentsStateChanged',
    send: (value) => send(IpcChannels.agentsStateChanged, value),
    measureBytes,
    ...stats
  })
  const runtime = createCoalescedBroadcast<unknown>({
    channel: 'agentsRuntimeStateChanged',
    send: (value) => send(IpcChannels.agentsRuntimeStateChanged, value),
    measureBytes,
    ...stats
  })

  return {
    stateChanged: (value) => state.push(value),
    runtimeStateChanged: (value) => runtime.push(value),
    channelRuntimeStateChanged: (snapshot) => send(IpcChannels.agentsChannelRuntimeStateChanged, snapshot)
  }
}
