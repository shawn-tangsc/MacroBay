import { describe, expect, it } from 'vitest'

import { agentSessionEventKinds } from '../repositories/agentSessionEvents'
import {
  mapRuntimeChunkToLedgerEvent,
  resolveAgentSessionTurnCause,
  summarizeForLedger
} from './agentSessionEventMapping'
import { markChannelSession, resetChannelSessions } from './channelToolApproval'

describe('过程事件翻译：chunk → 账本事件', () => {
  it('工具调用与结果各落一行，输出只留摘要 + 长度 + 哈希', () => {
    const call = mapRuntimeChunkToLedgerEvent({
      type: 'tool-input-available',
      sessionId: 'session-1',
      toolCallId: 'call-1',
      toolName: 'web_search',
      input: { query: 'macro' }
    })
    expect(call?.kind).toBe('tool-call')
    expect(call?.payload).toMatchObject({ source: 'runtime', toolCallId: 'call-1', toolName: 'web_search' })

    const result = mapRuntimeChunkToLedgerEvent({
      type: 'tool-output-available',
      sessionId: 'session-1',
      toolCallId: 'call-1',
      output: { rows: [1, 2, 3] }
    })
    expect(result?.kind).toBe('tool-result')
    expect(result?.payload).toMatchObject({ status: 'ok', toolCallId: 'call-1' })
    const summary = result?.payload.output as { preview: string; length: number; sha256: string }
    expect(summary.preview).toContain('"rows"')
    expect(summary.length).toBeGreaterThan(0)
    expect(summary.sha256).toHaveLength(64)
  })

  it('三种工具失败都记成 tool-result，状态用同一套闭集（不许「completed/failed」与「ok/error」并存）', () => {
    const error = mapRuntimeChunkToLedgerEvent({
      type: 'tool-output-error',
      sessionId: 's',
      toolCallId: 'c1',
      errorText: 'boom'
    })
    expect(error?.kind).toBe('tool-result')
    expect(error?.payload.status).toBe('error')

    const denied = mapRuntimeChunkToLedgerEvent({
      type: 'tool-output-denied',
      sessionId: 's',
      toolCallId: 'c2',
      message: 'nope'
    })
    expect(denied?.payload.status).toBe('denied')

    const productOk = mapRuntimeChunkToLedgerEvent({
      type: 'product-tool-call-finish',
      sessionId: 's',
      toolCallId: 'c3',
      productId: 'p',
      toolName: 't',
      status: 'completed'
    })
    expect(productOk?.payload.status).toBe('ok')

    const productTimeout = mapRuntimeChunkToLedgerEvent({
      type: 'product-tool-call-finish',
      sessionId: 's',
      toolCallId: 'c4',
      productId: 'p',
      toolName: 't',
      status: 'timeout'
    })
    expect(productTimeout?.payload.status).toBe('timeout')

    // 没见过的新终态：归一成 error，但原值留在 rawStatus 里，读者看得出这是「不认识」。
    // 这里刻意绕过类型（`as 'completed'`）：契约是闭集，但运行期可能是更新/更旧的进程发来的。
    const productUnknown = mapRuntimeChunkToLedgerEvent({
      type: 'product-tool-call-finish',
      sessionId: 's',
      toolCallId: 'c5',
      productId: 'p',
      toolName: 't',
      status: 'weird-new-status' as 'completed'
    })
    expect(productUnknown?.payload).toMatchObject({ status: 'error', rawStatus: 'weird-new-status' })
  })

  it('流式文本、思考流、工具参数 delta 都不落账本（一次回答不许写成几百行）', () => {
    for (const chunk of [
      { type: 'assistant-text-update', sessionId: 's', runId: 'r', text: 'abc', textDelta: 'c', mode: 'append' },
      { type: 'reasoning-start', sessionId: 's', runId: 'r', partId: 'p' },
      { type: 'reasoning-delta', sessionId: 's', runId: 'r', partId: 'p', delta: 'x' },
      { type: 'reasoning-end', sessionId: 's', runId: 'r', partId: 'p' },
      { type: 'tool-input-start', sessionId: 's', toolCallId: 'c', toolName: 't' },
      { type: 'tool-input-delta', sessionId: 's', toolCallId: 'c', inputTextDelta: 'x' }
    ] as const) {
      expect(mapRuntimeChunkToLedgerEvent(chunk as never)).toBeNull()
    }
  })

  it('审批 chunk 不在这里记：审批只有一个记录点（运行时那两个方法），两处都记会得到同一件事两行账', () => {
    expect(mapRuntimeChunkToLedgerEvent({
      type: 'tool-approval-request',
      approvalId: 'a1',
      sessionId: 's',
      toolCallId: 'c1',
      providerMetadata: { claudeAgent: { transport: 'claude-agent', toolName: 'write' } }
    })).toBeNull()
    expect(mapRuntimeChunkToLedgerEvent({
      type: 'tool-approval-resolved',
      approvalId: 'a1',
      sessionId: 's',
      toolCallId: 'c1',
      toolName: 'write',
      decision: 'allow'
    })).toBeNull()
  })

  it('控制信号落 runtime-diagnostic，认不出的 subtype 也照样带着，不许丢', () => {
    const mapped = mapRuntimeChunkToLedgerEvent({
      type: 'runtime-control',
      sessionId: 's',
      runId: 'r',
      source: 'claude-agent-sdk',
      subtype: 'max_turns_reached',
      message: 'hit the cap'
    })
    expect(mapped?.kind).toBe('runtime-diagnostic')
    expect(mapped?.payload).toMatchObject({ subtype: 'max_turns_reached', message: 'hit the cap' })
  })

  it('映射出来的每一种 kind 都在存储层的 12 类闭集里', () => {
    const drafts = [
      { type: 'tool-input-available', sessionId: 's', toolCallId: 'c', toolName: 't', input: {} },
      { type: 'tool-output-available', sessionId: 's', toolCallId: 'c', output: {} },
      { type: 'tool-output-error', sessionId: 's', toolCallId: 'c', errorText: 'e' },
      { type: 'tool-output-denied', sessionId: 's', toolCallId: 'c', message: 'm' },
      { type: 'product-tool-call-start', sessionId: 's', toolCallId: 'c', productId: 'p', toolName: 't' },
      { type: 'product-tool-call-finish', sessionId: 's', toolCallId: 'c', productId: 'p', toolName: 't', status: 'completed' },
      { type: 'runtime-control', sessionId: 's', runId: 'r', source: 'claude-agent-sdk', subtype: 'x' }
    ] as const
    for (const chunk of drafts) {
      const kind = mapRuntimeChunkToLedgerEvent(chunk as never)?.kind
      expect(kind).toBeDefined()
      expect(agentSessionEventKinds).toContain(kind)
    }
  })
})

describe('过程事件翻译：摘要永远拿得到', () => {
  it('超长输出只留前 2000 字，长度与哈希按全文算', () => {
    const text = 'x'.repeat(5000)
    const summary = summarizeForLedger(text)
    expect(summary.preview).toHaveLength(2000)
    expect(summary.length).toBe(5000)
    expect(summary.truncated).toBe(true)
    // 同一份内容两次得到同一个哈希（否则「同一份输出」就判不出来）。
    expect(summary.sha256).toBe(summarizeForLedger(text).sha256)
  })

  it('循环引用的对象不会把这一轮打断：退成字符串摘要', () => {
    const loop: Record<string, unknown> = {}
    loop.self = loop
    const summary = summarizeForLedger(loop)
    expect(summary.length).toBeGreaterThan(0)
    expect(summary.sha256).toHaveLength(64)
  })
})

describe('过程事件翻译：这一轮是谁触发的', () => {
  it('通道 / 定时 / 读者三档可穷举', () => {
    resetChannelSessions()
    expect(resolveAgentSessionTurnCause({ sessionId: 's1', runId: 'run-1' })).toBe('reader')
    expect(resolveAgentSessionTurnCause({ sessionId: 's2', runId: 'task-dispatch-abc' })).toBe('scheduled')
    markChannelSession('s3')
    expect(resolveAgentSessionTurnCause({ sessionId: 's3', runId: 'task-dispatch-abc' })).toBe('channel')
    resetChannelSessions()
  })
})
