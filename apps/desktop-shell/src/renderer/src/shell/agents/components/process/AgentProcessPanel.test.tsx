// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { expectWaitingFirst } from '@platform/ui/async/expectWaitingFirst'
import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { AgentTextProvider } from '../../agentTextProvider'
import AgentProcessPanel from './AgentProcessPanel'

const NOW = '2026-12-03T09:00:00.000Z'

function wireEvent(overrides: Partial<AgentSessionEventWire> = {}): AgentSessionEventWire {
  return {
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq: 0,
    kind: 'tool-call',
    turnId: 'run-1',
    payload: { source: 'runtime', toolCallId: 'call-1', toolName: 'web_search' },
    createdAt: NOW,
    ...overrides
  }
}

type Phase =
  | { kind: 'pending' }
  | { kind: 'epochs-missing' }
  | { kind: 'no-epochs' }
  | { kind: 'events-empty' }
  | { kind: 'events'; events: AgentSessionEventWire[] }

function installPlatform(phase: Phase): void {
  const epochs = phase.kind === 'no-epochs' || phase.kind === 'epochs-missing'
    ? []
    : [{ runtimeEpoch: 'epoch-1', firstSeq: 0, lastSeq: 1, eventCount: 2, startedAt: NOW, lastAt: NOW }]
  const listEpochs = vi.fn(() => {
    if (phase.kind === 'pending') return new Promise(() => undefined)
    if (phase.kind === 'epochs-missing') return Promise.resolve({ ok: false, reason: 'ledger-unavailable' })
    return Promise.resolve({ ok: true, epochs })
  })
  const listEvents = vi.fn(() => {
    if (phase.kind === 'pending') return new Promise(() => undefined)
    if (phase.kind === 'events-empty') return Promise.resolve({ ok: true, events: [] })
    if (phase.kind === 'events') return Promise.resolve({ ok: true, events: phase.events })
    return Promise.resolve({ ok: true, events: [] })
  })
  Object.assign(window, {
    platform: { agents: { listSessionEventEpochs: listEpochs, listSessionEvents: listEvents } }
  })
}

const panel = (): React.ReactElement => (
  <AgentTextProvider language="zh-CN">
    <AgentProcessPanel sessionId="session-1" />
  </AgentTextProvider>
)

async function renderAndWait(element: React.ReactElement): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(element)
  })
  await vi.waitFor(() => {
    expect(host.querySelector('[data-loading-state]')).toBeNull()
  })
  return host
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('过程面板：首帧只画「正在读」', () => {
  it('读还悬着时不许画空态、不许画错误', async () => {
    installPlatform({ kind: 'pending' })
    await expectWaitingFirst(panel())
  })

  it('读回来后画成时间线：索引有步号与标题，详情默认提示选一步', async () => {
    installPlatform({
      kind: 'events',
      events: [
        wireEvent({ seq: 0, kind: 'turn-start', payload: { cause: 'reader' } }),
        wireEvent({ seq: 1, kind: 'tool-result', payload: { toolName: 'web_search', status: 'ok' } })
      ]
    })
    const host = await renderAndWait(panel())
    expect(host.querySelectorAll('.agent-process__row')).toHaveLength(2)
    expect(host.textContent).toContain('#0')
    expect(host.textContent).toContain('轮次开始')
    expect(host.textContent).toContain('工具结果')
    // 没选步骤时右栏是提示，不是一块空白。
    expect(host.textContent).toContain('从左边选一步')
  })

  it('会话从来没记过 → 空态（never-created），不是错误', async () => {
    installPlatform({ kind: 'no-epochs' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(host.querySelector('[data-state="error"]')).toBeNull()
  })

  it('这一段确实没有事件 → 空态（not-yet），与「从没记过」分开', async () => {
    installPlatform({ kind: 'events-empty' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(host.querySelector('[data-state="error"]')).toBeNull()
  })

  it('读不到 → 错误 + 重试，不许折成空态', async () => {
    installPlatform({ kind: 'epochs-missing' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    expect(host.querySelector('[data-state="empty"]')).toBeNull()
    expect(host.textContent).toContain('重试')
  })
})
