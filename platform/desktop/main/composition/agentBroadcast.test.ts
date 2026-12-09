import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { IpcChannels } from '../../ipc/channels'
import { createAgentBroadcasts } from './agentBroadcast'

type Sent = { channel: string; payload: unknown }

function harness(log?: (level: 'info', event: string, fields?: Record<string, unknown>) => void) {
  const sent: Sent[] = []
  const window = { webContents: { send: (channel: string, payload: unknown) => { sent.push({ channel, payload }) } } }
  const broadcasts = createAgentBroadcasts({
    getMainWindow: () => window as never,
    ...(log === undefined ? {} : { log })
  })
  return { broadcasts, sent }
}

describe('智能体状态广播的合并', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('连推 5 次整份状态 → 只发 2 次（首包 + 尾包），尾包是最新那份', () => {
    const { broadcasts, sent } = harness()

    for (let index = 0; index < 5; index += 1) broadcasts.stateChanged({ index } as never)
    vi.advanceTimersByTime(200)

    const states = sent.filter((entry) => entry.channel === IpcChannels.agentsStateChanged)
    expect(states).toHaveLength(2)
    expect(states[states.length - 1]?.payload).toEqual({ index: 4 })
  })

  it('流式快照同样合并；通道运行时快照保持直发（低频事件不合并）', () => {
    const { broadcasts, sent } = harness()

    for (let index = 0; index < 8; index += 1) broadcasts.runtimeStateChanged({ token: index })
    broadcasts.channelRuntimeStateChanged({ generation: 1 })
    vi.advanceTimersByTime(200)

    const runtime = sent.filter((entry) => entry.channel === IpcChannels.agentsRuntimeStateChanged)
    expect(runtime.length).toBeLessThanOrEqual(2)
    expect(runtime[runtime.length - 1]?.payload).toEqual({ token: 7 })
    expect(sent.filter((entry) => entry.channel === IpcChannels.agentsChannelRuntimeStateChanged)).toHaveLength(1)
  })

  it('统计行报出合并前的次数与被合并的次数', () => {
    const log = vi.fn()
    const { broadcasts } = harness(log)

    for (let index = 0; index < 6; index += 1) broadcasts.runtimeStateChanged({ token: index })
    vi.advanceTimersByTime(10_500)
    // 统计行在「下一次推送或窗口结束时」落：这里再推一次把这一窗口结掉。
    // （这一次推送本身算进将关闭的那一窗口，所以 received 是 7 而不是 6 —— 边界行为，不影响读法。）
    broadcasts.runtimeStateChanged({ token: 6 })

    const line = log.mock.calls.find((call) => call[1] === 'agent.broadcast')
    expect(line?.[0]).toBe('info')
    const fields = line?.[2] as { channel: string; received: number; sent: number; dropped: number }
    expect(fields.channel).toBe('agentsRuntimeStateChanged')
    expect(fields.received).toBeGreaterThanOrEqual(6)
    expect(fields.dropped).toBeGreaterThan(0)
  })

  it('没有窗口时不抛（主窗可被销毁重建）', () => {
    const broadcasts = createAgentBroadcasts({ getMainWindow: () => null })

    expect(() => broadcasts.stateChanged({} as never)).not.toThrow()
  })
})
