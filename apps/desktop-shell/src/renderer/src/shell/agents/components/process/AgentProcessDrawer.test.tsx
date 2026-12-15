// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { AgentTextProvider } from '../../agentTextProvider'
import AgentProcessDrawer from './AgentProcessDrawer'

/**
 * 抽屉这一层的唯一职责：把会话创建时刻**真传下去**。
 *
 * 用例存在的理由：面板单测里是直接给 `sessionCreatedAt` 的，所以「早于过程记录上线」在用例里过得去、
 * 在真机上却永远不可达（抽屉没传 → `Date.parse('')` → 永远落「从没记过」）。这条用例从抽屉入口进来，
 * 走的就是真机那条路。
 */

const LEDGER_SINCE = '2026-09-01T00:00:00.000Z'

afterEach(() => {
  document.body.innerHTML = ''
})

function installEmptyLedger(): void {
  Object.assign(window, {
    platform: {
      agents: {
        listSessionEventEpochs: vi.fn(() =>
          Promise.resolve({ ok: true, epochs: [], ledgerSince: LEDGER_SINCE })
        ),
        listSessionEvents: vi.fn(() => Promise.resolve({ ok: true, events: [] })),
        listSessionEventsBySeqRange: vi.fn(() => Promise.resolve({ ok: true, events: [] }))
      }
    }
  })
}

async function renderDrawer(sessionCreatedAt: string): Promise<void> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AgentTextProvider language="zh-CN">
        <AgentProcessDrawer
          open
          sessionId="session-1"
          sessionCreatedAt={sessionCreatedAt}
          onClose={() => undefined}
        />
      </AgentTextProvider>
    )
  })
}

describe('过程抽屉：会话创建时刻要真的传到面板', () => {
  it('会话早于记录上线 → 从抽屉进来也能走到「早于过程记录上线」', async () => {
    installEmptyLedger()
    await renderDrawer('2026-06-01T00:00:00.000Z')
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-process-notice]')).not.toBeNull()
    })
    expect(document.body.textContent).toContain('早于过程记录上线')
  })

  it('会话晚于记录上线 → 落「从没记过」那种空态，两态不是一句', async () => {
    installEmptyLedger()
    await renderDrawer('2026-10-01T00:00:00.000Z')
    await vi.waitFor(() => {
      expect(document.body.querySelector('[data-state="empty"]')).not.toBeNull()
    })
    expect(document.body.textContent).not.toContain('早于过程记录上线')
  })
})
