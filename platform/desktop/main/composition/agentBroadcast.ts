import type { BrowserWindow } from 'electron'

import { IpcChannels } from '../../ipc/channels'

/**
 * 通道运行时状态广播的**唯一出处**。
 *
 * 旧的智能体完整状态与运行时快照合并广播已没有主进程调用者：
 * 旧 agent 运行时已退出启动链，DSH 侧有自己的会话状态通道。
 * 这里只保留通道设置页仍在用的运行时快照直发。
 *
 * 状态读法：**每次发送前现取窗口**。主窗可被销毁重建，持有旧引用会把事件发进死窗口，
 * 而那种失败在界面上表现为「状态一直不更新」，不报错。
 */
export type AgentBroadcastPorts = Readonly<{
  getMainWindow: () => BrowserWindow | null
}>

export type AgentBroadcasts = Readonly<{
  channelRuntimeStateChanged: (snapshot: unknown) => void
}>

export function createAgentBroadcasts(ports: AgentBroadcastPorts): AgentBroadcasts {
  const send = (channel: string, payload: unknown): void => {
    ports.getMainWindow()?.webContents.send(channel, payload)
  }
  return {
    channelRuntimeStateChanged: (snapshot) => send(IpcChannels.agentsChannelRuntimeStateChanged, snapshot)
  }
}
