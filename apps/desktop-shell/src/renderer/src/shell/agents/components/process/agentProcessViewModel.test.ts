import { describe, expect, it } from 'vitest'

import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { buildAgentProcessRow, buildAgentProcessRows } from './agentProcessViewModel'

function event(overrides: Partial<AgentSessionEventWire> = {}): AgentSessionEventWire {
  return {
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq: 0,
    kind: 'tool-call',
    turnId: 'run-1',
    payload: {},
    createdAt: '2026-12-03T09:00:00.000Z',
    ...overrides
  }
}

const summary = (preview: string) => ({
  preview,
  length: preview.length,
  truncated: false,
  sha256: 'x'
})

describe('过程流时间线：每行只报它知道的事', () => {
  it('按 seq 排，不按到达顺序', () => {
    const rows = buildAgentProcessRows([
      event({ seq: 2 }),
      event({ seq: 0 }),
      event({ seq: 1 })
    ])
    expect(rows.map((row) => row.seq)).toEqual([0, 1, 2])
  })

  it('工具调用：标题 + 工具名 + 输入摘要；没有终态就不给状态（不画点）', () => {
    const row = buildAgentProcessRow(
      event({
        kind: 'tool-call',
        payload: {
          source: 'runtime',
          toolCallId: 'call-1',
          toolName: 'web_search',
          input: summary('{"q":"macro"}')
        }
      })
    )
    expect(row.titleKey).toBe('processFlow.kind.toolCall')
    expect(row.subject).toBe('web_search')
    expect(row.status).toBeNull()
    expect(row.did).toContainEqual({ labelKey: 'processFlow.fields.tool', value: 'web_search' })
    expect(row.got).toEqual([{ labelKey: 'processFlow.detail.got', value: '{"q":"macro"}' }])
  })

  it('工具结果：四种终态各一个档位；成功/失败/被拒/超时 不许写成同一句', () => {
    const cases = [
      ['ok', 'processFlow.status.ok', 'ok'],
      ['error', 'processFlow.status.error', 'bad'],
      ['denied', 'processFlow.status.denied', 'warn'],
      ['timeout', 'processFlow.status.timeout', 'warn'],
      ['cancelled', 'processFlow.status.cancelled', 'muted']
    ] as const
    for (const [status, labelKey, tone] of cases) {
      const row = buildAgentProcessRow(event({ kind: 'tool-result', payload: { status } }))
      expect(row.status).toEqual({ labelKey, tone })
    }
  })

  it('产品工具只有输出哈希时，写哈希而不是「没有输出」', () => {
    const row = buildAgentProcessRow(
      event({
        kind: 'tool-result',
        payload: { source: 'product', status: 'ok', outputHash: 'sha256:abcd', durationMs: 120 }
      })
    )
    expect(row.got).toEqual([{ labelKey: 'processFlow.detail.got', value: 'sha256:abcd' }])
    expect(row.state).toContainEqual({ labelKey: 'processFlow.fields.duration', value: '120 ms' })
  })

  it('产品工具没有输入摘要时，输入那一格整行不出现（不写「无输入」）', () => {
    const row = buildAgentProcessRow(
      event({ kind: 'tool-call', payload: { source: 'product', toolName: 'list_packages', productId: 'p1' } })
    )
    expect(row.got).toEqual([])
    expect(row.did).toContainEqual({ labelKey: 'processFlow.fields.product', value: 'p1' })
  })

  it('轮次开始：起因是句子不是数据，用键留给调用点解析', () => {
    const row = buildAgentProcessRow(event({ kind: 'turn-start', payload: { cause: 'scheduled' } }))
    expect(row.subject).toBeNull()
    expect(row.subjectKey).toBe('processFlow.cause.scheduled')
    expect(row.did).toEqual([{ labelKey: 'processFlow.fields.outcome', valueKey: 'processFlow.cause.scheduled' }])
    expect(row.status).toBeNull()
  })

  it('轮次结束：终态给状态点；paused 带停止原因', () => {
    const row = buildAgentProcessRow(
      event({ kind: 'turn-end', payload: { outcome: 'paused', stopReasonKind: 'user-stop' } })
    )
    expect(row.status).toEqual({ labelKey: 'processFlow.status.paused', tone: 'warn' })
    expect(row.state).toContainEqual({ labelKey: 'processFlow.fields.subtype', value: 'user-stop' })
  })

  it('不认识的一步：标题与 substr 都点名，不静默跳过', () => {
    const row = buildAgentProcessRow(event({ kind: 'unknown', payload: { chunkType: 'brand-new-chunk' } }))
    expect(row.titleKey).toBe('processFlow.kind.unknown')
    expect(row.subject).toBe('brand-new-chunk')
  })

  it('审批：请求与裁决是两行，裁决那行带上谁裁的', () => {
    const request = buildAgentProcessRow(
      event({ kind: 'approval', payload: { phase: 'request', approvalId: 'a1', toolName: 'write_file' } })
    )
    expect(request.titleKey).toBe('processFlow.kind.approvalRequest')
    expect(request.status).toBeNull()

    const decision = buildAgentProcessRow(
      event({ kind: 'approval', payload: { phase: 'decision', decision: 'deny', decidedBy: 'channel' } })
    )
    expect(decision.titleKey).toBe('processFlow.kind.approvalDecision')
    expect(decision.state).toContainEqual({ labelKey: 'processFlow.fields.approval', value: 'deny' })
    expect(decision.state).toContainEqual({ labelKey: 'processFlow.fields.approval', value: 'channel' })
  })

  it('闭集里没有生产者的种类（compaction / reader-input / session-state）显示成中性的「一步过程」，不编句子', () => {
    for (const kind of ['compaction', 'reader-input', 'session-state', 'upstream-request']) {
      const row = buildAgentProcessRow(event({ kind, payload: {} }))
      expect(row.titleKey).toBe('processFlow.kind.other')
      expect(row.subject).toBe(kind)
      expect(row.status).toBeNull()
    }
  })
})
