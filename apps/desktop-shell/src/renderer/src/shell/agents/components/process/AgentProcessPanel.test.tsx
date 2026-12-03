// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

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
  | { kind: 'epochs-future' }
  | { kind: 'no-epochs'; ledgerSince?: string | null }
  | { kind: 'events-empty'; twoEpochs?: boolean }
  | { kind: 'events'; events: AgentSessionEventWire[]; twoEpochs?: boolean }

const rangeRows = vi.fn()

function installPlatform(phase: Phase): void {
  const twoEpochs = phase.kind === 'events' || phase.kind === 'events-empty' ? phase.twoEpochs === true : false
  const epochs = phase.kind === 'no-epochs' || phase.kind === 'epochs-missing' || phase.kind === 'epochs-future'
    ? []
    : twoEpochs
      ? [
          { runtimeEpoch: 'epoch-2', firstSeq: 0, lastSeq: 1, eventCount: 2, startedAt: NOW, lastAt: NOW },
          { runtimeEpoch: 'epoch-1', firstSeq: 0, lastSeq: 1, eventCount: 2, startedAt: NOW, lastAt: NOW }
        ]
      : [{ runtimeEpoch: 'epoch-1', firstSeq: 0, lastSeq: 1, eventCount: 2, startedAt: NOW, lastAt: NOW }]
  const listEpochs = vi.fn(() => {
    if (phase.kind === 'pending') return new Promise(() => undefined)
    if (phase.kind === 'epochs-missing') return Promise.resolve({ ok: false, reason: 'ledger-unavailable' })
    if (phase.kind === 'epochs-future') return Promise.resolve({ ok: false, reason: 'ledger-schema-future' })
    const ledgerSince = phase.kind === 'no-epochs' ? phase.ledgerSince ?? null : '2026-01-01T00:00:00.000Z'
    return Promise.resolve({ ok: true, epochs, ledgerSince })
  })
  const listEvents = vi.fn(() => {
    if (phase.kind === 'pending') return new Promise(() => undefined)
    if (phase.kind === 'events-empty') return Promise.resolve({ ok: true, events: [] })
    if (phase.kind === 'events') return Promise.resolve({ ok: true, events: phase.events })
    return Promise.resolve({ ok: true, events: [] })
  })
  Object.assign(window, {
    platform: {
      agents: {
        listSessionEventEpochs: listEpochs,
        listSessionEvents: listEvents,
        listSessionEventsBySeqRange: rangeRows
      }
    }
  })
}

const panel = (sessionCreatedAt: string | null = '2026-06-01T00:00:00.000Z'): React.ReactElement => (
  <AgentTextProvider language="zh-CN">
    <AgentProcessPanel sessionId="session-1" sessionCreatedAt={sessionCreatedAt} />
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

describe('过程面板：六种「没有」两两看得出区别', () => {
  it('早于过程记录上线 → 陈述句（不是空态、也不是错误）', async () => {
    installPlatform({ kind: 'no-epochs', ledgerSince: '2026-09-01T00:00:00.000Z' })
    const host = await renderAndWait(panel('2026-06-01T00:00:00.000Z'))
    expect(host.querySelector('[data-process-notice]')).not.toBeNull()
    expect(host.textContent).toContain('早于过程记录上线')
  })

  it('在记录上线之后建的会话却一条没有 → 空态，与上一条不是同一句', async () => {
    installPlatform({ kind: 'no-epochs', ledgerSince: '2026-09-01T00:00:00.000Z' })
    const host = await renderAndWait(panel('2026-10-01T00:00:00.000Z'))
    expect(host.querySelector('[data-process-notice]')).toBeNull()
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    // 平台那句是「还没有发生过」；和「早于上线」不是一句。
    expect(host.textContent).not.toContain('早于过程记录上线')
    expect(host.textContent).toContain('还没有发生过')
  })

  it('这一段没有事件 → 另一句空态（「这段时间里确实没有记录」）', async () => {
    installPlatform({ kind: 'events-empty' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-state="empty"]')).not.toBeNull()
    expect(host.textContent).toContain('这段时间里确实没有记录')
  })

  it('库比本版新 → 陈述句且**不给重试**（重试不会变好）', async () => {
    installPlatform({ kind: 'epochs-future' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-process-notice]')).not.toBeNull()
    expect(host.textContent).toContain('比当前版本新')
    expect(host.textContent).not.toContain('重试')
  })

  it('账本没建好 → 错误 + 重试，且句子与「库太新」不同', async () => {
    installPlatform({ kind: 'epochs-missing' })
    const host = await renderAndWait(panel())
    expect(host.querySelector('[data-state="error"]')).not.toBeNull()
    expect(host.textContent).toContain('账本还没建好')
    expect(host.textContent).toContain('重试')
  })
})

describe('过程面板：第二段的三格', () => {
  it('有更早的段 → 画「运行时重启过，以下是新的一段」', async () => {
    installPlatform({ kind: 'events', twoEpochs: true, events: [wireEvent({ seq: 0 })] })
    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('运行时重启过')
  })

  it('不认识的一步 → 先给「有 N 步不认识」', async () => {
    installPlatform({
      kind: 'events',
      events: [
        wireEvent({ seq: 0, kind: 'unknown', payload: { chunkType: 'brand-new' } }),
        wireEvent({ seq: 1, kind: 'unknown', payload: { chunkType: 'another-new' } })
      ]
    })
    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('有 2 步不认识')
    expect(host.textContent).toContain('brand-new')
  })

  it('折起一段 → 点展开走区间通道，原文回来后才显示', async () => {
    const events: AgentSessionEventWire[] = Array.from({ length: 20 }, (_, index) =>
      wireEvent({
        seq: index,
        kind: index % 2 === 0 ? 'tool-call' : 'tool-result',
        payload: index % 2 === 0 ? { toolCallId: `c${index}` } : { toolCallId: `c${index - 1}`, status: 'ok' }
      })
    )
    installPlatform({ kind: 'events', events })
    // 区间接口返回整段原文（这里是前 8 条，含 seq 7）。
    rangeRows.mockResolvedValue({
      ok: true,
      events: events.slice(0, 8)
    })

    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('已折起 · 20 步')
    // 同一屏的头号计数不能自相矛盾：折起的是 20 步，头部就得写 20 步（不是 0）。
    expect(host.querySelector('.agent-process__index-header')?.textContent ?? '').toContain('20 步')
    const expand = host.querySelector('.agent-process__expand') as HTMLButtonElement
    await act(async () => {
      expand.click()
    })
    await vi.waitFor(() => {
      expect(rangeRows).toHaveBeenCalledWith('session-1', { runtimeEpoch: 'epoch-1', fromSeq: 0, toSeq: 19 })
    })
    await vi.waitFor(() => {
      // 光把按钮换成「收起」不算展开：原文必须真的出现在 DOM 里。
      expect(host.querySelector('.agent-process__folded-rows')).not.toBeNull()
    })
    expect(host.textContent).toContain('收起')
    // 第 7 条（seq 7）是折起段里的一行，展开后要能看到它的标题。
    expect(host.textContent).toContain('#7')
  })
})

describe('过程面板：审批四态与折起时的加载', () => {
  const approvalEvents = (decision: Record<string, unknown>): AgentSessionEventWire[] => [
    wireEvent({
      seq: 0,
      kind: 'approval',
      payload: { phase: 'request', approvalId: 'a1', toolCallId: 'c1', toolName: 'write_file' }
    }),
    wireEvent({
      seq: 1,
      kind: 'approval',
      payload: { phase: 'decision', approvalId: 'a1', ...decision },
      createdAt: '2026-12-03T09:00:09.000Z'
    })
  ]

  it('超时那一条写「超时未处理」，不许画成「已拒绝」', async () => {
    installPlatform({ kind: 'events', events: approvalEvents({ decision: 'deny', decidedBy: 'timeout' }) })
    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('超时未处理')
    expect(host.textContent).not.toContain('已拒绝')
  })

  it('读者拒绝那一条写「已拒绝」，与超时不是同一句', async () => {
    installPlatform({ kind: 'events', events: approvalEvents({ decision: 'deny', decidedBy: 'user' }) })
    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('已拒绝')
    expect(host.textContent).not.toContain('超时未处理')
  })

  it('等待中：只有请求没有裁决 → 「等待你确认」', async () => {
    installPlatform({
      kind: 'events',
      events: [
        wireEvent({
          seq: 0,
          kind: 'approval',
          payload: { phase: 'request', approvalId: 'a1', toolCallId: 'c1', toolName: 'write_file' }
        })
      ]
    })
    const host = await renderAndWait(panel())
    expect(host.textContent).toContain('等待你确认')
  })

  it('展开折起段时加载只占那一行：时间线不重画、不闪成空', async () => {
    let resolveRange!: (value: { ok: true; events: AgentSessionEventWire[] }) => void
    const pending = new Promise<{ ok: true; events: AgentSessionEventWire[] }>((resolve) => {
      resolveRange = resolve
    })
    rangeRows.mockReturnValue(pending)
    const events: AgentSessionEventWire[] = [
      // 前面留一条非工具行：折起的只是那 20 条工具行，时间线本身还在。
      wireEvent({ seq: 0, kind: 'turn-start', payload: { cause: 'reader' } }),
      ...Array.from({ length: 20 }, (_, index) =>
        wireEvent({
          seq: index + 1,
          kind: index % 2 === 0 ? 'tool-call' : 'tool-result',
          payload: index % 2 === 0 ? { toolCallId: `c${index}` } : { toolCallId: `c${index - 1}`, status: 'ok' }
        })
      )
    ]
    installPlatform({ kind: 'events', events })

    const host = await renderAndWait(panel())
    expect(host.querySelectorAll('.agent-process__row').length).toBeGreaterThan(0)
    const expand = host.querySelector('.agent-process__expand') as HTMLButtonElement
    await act(async () => {
      expand.click()
    })
    // 读还在飞的时候：时间线仍在、只在那一行里有加载标记。
    expect(host.querySelectorAll('.agent-process__row').length).toBeGreaterThan(0)
    expect(host.querySelector('.agent-process__folded [data-loading-state]')).not.toBeNull()
    await act(async () => {
      resolveRange({ ok: true, events: events.slice(0, 2) })
      await pending
    })
  })
})

describe('过程面板：计数与中英两支', () => {
  it('右上计数只数步数、带单位，不把标记行算进去', async () => {
    installPlatform({
      kind: 'events',
      events: [
        wireEvent({ seq: 0, kind: 'turn-start', payload: { cause: 'reader' } }),
        wireEvent({ seq: 1, kind: 'unknown', payload: { chunkType: 'x' } })
      ]
    })
    const host = await renderAndWait(panel())
    // 两条 row + 一条「有 N 步不认识」标记：计数是 2 步，不是 3。
    expect(host.textContent).toContain('2 步')
  })

  it('英文界面里键值分隔符是半角冒号 + 空格，不是中文全角冒号', async () => {
    installPlatform({
      kind: 'events',
      events: [
        wireEvent({ seq: 0, kind: 'tool-call', payload: { toolCallId: 'c1', toolName: 'web_search' } })
      ]
    })
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        <AgentTextProvider language="en-US">
          <AgentProcessPanel sessionId="session-1" sessionCreatedAt="2026-06-01T00:00:00.000Z" />
        </AgentTextProvider>
      )
    })
    await vi.waitFor(() => expect(host.querySelector('.agent-process__row')).not.toBeNull())
    await act(async () => {
      ;(host.querySelector('.agent-process__row') as HTMLButtonElement).click()
    })
    expect(host.textContent).not.toContain('：')
    expect(host.textContent).toContain('Tool: ')
  })
})

describe('过程面板：展开后的折起行是真控件、真排版', () => {
  const foldedEvents: AgentSessionEventWire[] = [
    wireEvent({ seq: 0, kind: 'turn-start', payload: { cause: 'reader' } }),
    ...Array.from({ length: 20 }, (_, index) =>
      wireEvent({
        seq: index + 1,
        kind: index % 2 === 0 ? 'tool-call' : 'tool-result',
        payload: index % 2 === 0 ? { toolCallId: `c${index}` } : { toolCallId: `c${index - 1}`, status: 'ok' }
      })
    )
  ]

  async function expandFold(): Promise<HTMLElement> {
    rangeRows.mockResolvedValue({ ok: true, events: foldedEvents.slice(0, 9) })
    installPlatform({ kind: 'events', events: foldedEvents })
    const host = await renderAndWait(panel())
    const expand = host.querySelector('.agent-process__expand') as HTMLButtonElement
    await act(async () => {
      expand.click()
    })
    await vi.waitFor(() => expect(host.querySelector('.agent-process__folded-rows')).not.toBeNull())
    return host
  }

  it('点展开后的 #8，右边换成那一步的详情（不是停在「从左边选一步」）', async () => {
    const host = await expandFold()
    const rows = [...host.querySelectorAll('.agent-process__folded-rows .agent-process__row')]
    const target = rows.find((row) => row.textContent?.includes('#8')) as HTMLButtonElement
    expect(target).toBeDefined()
    expect(host.textContent).toContain('从左边选一步')

    await act(async () => {
      target.click()
    })
    expect(target.getAttribute('aria-current')).toBe('true')
    // 右边真的换了内容：提示句消失，出现「做了什么 / 拿到什么 / 状态」三行里至少一行。
    expect(host.textContent).not.toContain('从左边选一步')
    expect(host.querySelector('.agent-process__detail')?.textContent ?? '').toContain('状态')
  })

  it('展开的原文排在「已折起」那一行**下面**、整宽，不是挤在它右边', async () => {
    const host = await expandFold()
    const block = host.querySelector('.agent-process__folded')
    const head = block?.querySelector('.agent-process__folded-head')
    const rows = block?.querySelector('.agent-process__folded-rows')
    expect(head).not.toBeNull()
    expect(rows).not.toBeNull()
    // 结构：两者是兄弟，原文不在头行里；文档顺序上头行在前。
    expect(head?.contains(rows!)).toBe(false)
    expect(head!.compareDocumentPosition(rows!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(block?.lastElementChild).toBe(rows)
    // 无头环境量不到真实布局，所以这里钉住那条**决定方向的规则**本身：
    // 折起块必须是列向（头行在上、原文在下）。改成 row 时这条红。
    const css = readFileSync(resolve(__dirname, 'agentProcess.css'), 'utf8')
    const foldedBlock = css.slice(css.indexOf('.agent-process__folded {'), css.indexOf('.agent-process__folded-head'))
    expect(foldedBlock).toContain('flex-direction: column')
  })
})

describe('过程面板：展开控件的状态与缩进', () => {
  const foldedEvents: AgentSessionEventWire[] = [
    wireEvent({ seq: 0, kind: 'turn-start', payload: { cause: 'reader' } }),
    ...Array.from({ length: 20 }, (_, index) =>
      wireEvent({
        seq: index + 1,
        kind: index % 2 === 0 ? 'tool-call' : 'tool-result',
        payload: index % 2 === 0 ? { toolCallId: `c${index}` } : { toolCallId: `c${index - 1}`, status: 'ok' }
      })
    )
  ]

  it('展开按钮带 aria-expanded，展开前后由 false 变 true', async () => {
    rangeRows.mockResolvedValue({ ok: true, events: foldedEvents.slice(0, 9) })
    installPlatform({ kind: 'events', events: foldedEvents })
    const host = await renderAndWait(panel())
    const button = host.querySelector('.agent-process__expand') as HTMLButtonElement
    expect(button.getAttribute('aria-expanded')).toBe('false')
    await act(async () => {
      button.click()
    })
    const reopened = () => host.querySelector('.agent-process__expand') as HTMLButtonElement
    await vi.waitFor(() => expect(reopened().getAttribute('aria-expanded')).toBe('true'))
  })

  it('展开行与普通行的左缘对齐规则成立（无头环境量不到像素，钉决定缩进的那两条规则）', () => {
    const css = readFileSync(resolve(__dirname, 'agentProcess.css'), 'utf8')
    const blockOf = (selector: string): string => {
      const start = css.indexOf(`${selector} {`)
      return css.slice(start, css.indexOf('}', start))
    }
    // 普通行：border-left 2 + padding-left 8 = 10。
    expect(blockOf('.agent-process__row')).toContain('padding: 6px 8px')
    // 折起块与原文容器都**不许**再加左内距，否则原文整体右移。
    const folded = blockOf('.agent-process__folded')
    expect(folded).toContain('padding: 6px 0')
    const rows = blockOf('.agent-process__folded-rows')
    expect(rows).not.toContain('padding-left')
    // 头行补 8，与普通行文字同一条左缘。
    expect(blockOf('.agent-process__folded-head')).toContain('padding-left: 8px')
  })
})
