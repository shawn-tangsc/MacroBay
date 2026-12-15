// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { AgentTextProvider } from '../../agentTextProvider'
import AgentProcessPanel from './AgentProcessPanel'

/**
 * 真机第一次跑出来的那一轮（39 步）做成夹具：12 次 Bash 调用、多条 error、
 * 两条 mcp 工具、若干成功、一条结论正文、一条轮次结束。
 *
 * 为什么用真数据：三两行假数据看不出「右栏整片空白」这类问题——它是**真实条数与真实形状**
 * 才暴露出来的。这份序列逐条对应会话里看到的 39 行。
 */
const NOW = '2026-12-04T02:00:00.000Z'

type Step = { kind: string; toolName?: string; status?: string; text?: string; subtype?: string }

const STEPS: Step[] = [
  { kind: 'turn-start' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'runtime-diagnostic', subtype: 'task_started' },
  { kind: 'runtime-diagnostic', subtype: 'task_notification' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'runtime-diagnostic', subtype: 'task_started' },
  { kind: 'runtime-diagnostic', subtype: 'task_notification' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'Bash' },
  { kind: 'tool-call', toolName: 'mcp__market-intelligence__get_cross_asset_snapshot' },
  { kind: 'tool-call', toolName: 'mcp__market-intelligence__describe_intelligence_capabilities' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-call', toolName: 'get_cross_asset_snapshot' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-result', status: 'error' },
  { kind: 'tool-call', toolName: 'describe_intelligence_capabilities' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-call', toolName: 'mcp__market-intelligence__get_cross_asset_snapshot' },
  { kind: 'tool-call', toolName: 'get_cross_asset_snapshot' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-call', toolName: 'mcp__market-intelligence__get_daily_pulse' },
  { kind: 'tool-call', toolName: 'get_daily_pulse' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'tool-result', status: 'ok' },
  { kind: 'assistant-text', text: '本次会话未提供 WebSearch/WebFetch 工具…' },
  { kind: 'turn-end' }
]

function buildEvents(): AgentSessionEventWire[] {
  return STEPS.map((step, seq) => ({
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq,
    kind: step.kind,
    turnId: 'run-1',
    payload:
      step.kind === 'turn-start'
        ? { turnId: 'run-1', runId: 'run-1', cause: 'reader' }
        : step.kind === 'turn-end'
          ? { turnId: 'run-1', outcome: 'success' }
          : step.kind === 'tool-call'
            ? { source: 'runtime', toolCallId: `call-${seq}`, toolName: step.toolName }
            : step.kind === 'tool-result'
              ? { source: 'runtime', toolCallId: `call-${seq - 1}`, status: step.status }
              : step.kind === 'runtime-diagnostic'
                ? { source: 'claude-agent-sdk', subtype: step.subtype }
                : { turnId: 'run-1', text: step.text ?? '', modelId: 'tokenrhythm:deepseek-v4.1-flash-1…' },
    createdAt: NOW
  }))
}

const EVENTS = buildEvents()

function installPlatform(): void {
  Object.assign(window, {
    platform: {
      agents: {
        listSessionEventEpochs: vi.fn(() =>
          Promise.resolve({
            ok: true,
            epochs: [{ runtimeEpoch: 'epoch-1', firstSeq: 0, lastSeq: 38, eventCount: 39, startedAt: NOW, lastAt: NOW }],
            ledgerSince: '2026-11-01T00:00:00.000Z'
          })
        ),
        listSessionEvents: vi.fn(() => Promise.resolve({ ok: true, events: EVENTS })),
        listSessionEventsBySeqRange: vi.fn(() => Promise.resolve({ ok: true, events: [] }))
      }
    }
  })
}

async function renderPanel(): Promise<HTMLElement> {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () => {
    root.render(
      <AgentTextProvider language="zh-CN">
        <AgentProcessPanel sessionId="session-1" sessionCreatedAt="2026-12-04T00:00:00.000Z" />
      </AgentTextProvider>
    )
  })
  await vi.waitFor(() => expect(host.querySelector('.agent-process__row')).not.toBeNull())
  return host
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('真机那一轮（39 步）复现：右栏不许整片空白', () => {
  it('两栏结构成立：.agent-process 恰好两个子项（左索引 + 右详情）', async () => {
    installPlatform()
    const host = await renderPanel()
    const grid = host.querySelector('.agent-process')
    expect(grid).not.toBeNull()
    expect(grid?.children).toHaveLength(2)
    expect(grid?.children[0]?.querySelector('.agent-process__index')).not.toBeNull()
    expect(grid?.children[1]?.className).toBe('agent-process__detail')
  })

  it('没选步骤时右栏必须有那句提示（不是空白）', async () => {
    installPlatform()
    const host = await renderPanel()
    const detail = host.querySelector('.agent-process__detail')
    expect(detail).not.toBeNull()
    expect(detail?.textContent?.trim()).not.toBe('')
    expect(detail?.textContent).toContain('从左边选一步')
  })

  it('39 行都在，头部写「39 步」', async () => {
    installPlatform()
    const host = await renderPanel()
    expect(host.querySelectorAll('.agent-process__row')).toHaveLength(39)
    expect(host.querySelector('.agent-process__index-header')?.textContent ?? '').toContain('39 步')
  })

  it('点第 5 步，右边出现它的三行（做了什么 / 拿到什么 / 状态）', async () => {
    installPlatform()
    const host = await renderPanel()
    const rows = [...host.querySelectorAll('.agent-process__row')] as HTMLButtonElement[]
    const target = rows.find((row) => row.textContent?.includes('#5'))!
    await act(async () => {
      target.click()
    })
    const detail = host.querySelector('.agent-process__detail')
    expect(detail?.textContent).toContain('做了什么')
    expect(detail?.textContent).toContain('Bash')
  })
})

describe('右栏不许被压成 0 宽（真机整片空白的那个机制）', () => {
  it('两栏的宽度规则成立：容器满宽 + 详情列有下限 + 详情允许收缩', () => {
    const css = readFileSync(resolve(__dirname, 'agentProcess.css'), 'utf8')
    const blockOf = (selector: string): string => {
      // 只认**行首**的选择器：注释里也出现过 `.agent-process { height: 100% }` 这样的字面，
      // 直接 indexOf 会读到注释那一处（这条用例自己踩过一次）。
      const start = css.indexOf(`\n${selector} {`) + 1
      expect(start).toBeGreaterThan(0)
      return css.slice(start, css.indexOf('}', start))
    }
    // 容器宽度显式满宽：不靠父级 stretch。
    expect(blockOf('.agent-process')).toContain('width: 100%')
    // 详情列有下限：容器再窄也不会是 0 宽（0 宽 + overflow 会把内容裁成空白）。
    expect(blockOf('.agent-process')).toContain('minmax(240px, 1fr)')
    // 详情自身允许收缩到内容宽以下。
    expect(blockOf('.agent-process__detail')).toContain('min-width: 0')
  })

  it('右栏哪怕没有选中，也一定有可读文字（空白面板判不合格）', async () => {
    installPlatform()
    const host = await renderPanel()
    const detail = host.querySelector('.agent-process__detail')
    expect((detail?.textContent ?? '').trim().length).toBeGreaterThan(0)
  })
})
