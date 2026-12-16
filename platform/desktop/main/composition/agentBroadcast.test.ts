import { describe, expect, it } from 'vitest'

import { IpcChannels } from '../../ipc/channels'
import { createAgentBroadcasts } from './agentBroadcast'

type Sent = { channel: string; payload: unknown }

function harness() {
  const sent: Sent[] = []
  const window = { webContents: { send: (channel: string, payload: unknown) => { sent.push({ channel, payload }) } } }
  const broadcasts = createAgentBroadcasts({
    getMainWindow: () => window as never
  })
  return { broadcasts, sent }
}

describe('通道运行时状态广播', () => {
  it('通道运行时快照直发给主窗', () => {
    const { broadcasts, sent } = harness()

    broadcasts.channelRuntimeStateChanged({ generation: 1 })

    expect(sent).toEqual([
      { channel: IpcChannels.agentsChannelRuntimeStateChanged, payload: { generation: 1 } }
    ])
  })

  it('没有窗口时不抛（主窗可被销毁重建）', () => {
    const broadcasts = createAgentBroadcasts({ getMainWindow: () => null })

    expect(() => broadcasts.channelRuntimeStateChanged({})).not.toThrow()
  })
})
