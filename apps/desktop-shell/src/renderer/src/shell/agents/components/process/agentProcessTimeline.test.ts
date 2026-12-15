import { describe, expect, it } from 'vitest'

import type { AgentSessionEventWire } from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

import { PROCESS_FOLD_THRESHOLD, buildAgentProcessTimeline } from './agentProcessTimeline'

const NOW = '2026-12-03T09:00:00.000Z'

function event(overrides: Partial<AgentSessionEventWire> = {}): AgentSessionEventWire {
  return {
    sessionId: 'session-1',
    runtimeEpoch: 'epoch-1',
    seq: 0,
    kind: 'tool-call',
    turnId: 'run-1',
    payload: {},
    createdAt: NOW,
    ...overrides
  }
}

function rowsOf(items: ReturnType<typeof buildAgentProcessTimeline>, seq: number) {
  const item = items.find((candidate) => candidate.type === 'row' && candidate.row.seq === seq)
  if (item === undefined || item.type !== 'row') throw new Error(`no row ${seq}`)
  return item
}

describe('时间线派生：有调用无结果', () => {
  it('这一轮已经结束、并且没有同 toolCallId 的结果 → 判「没有结果」', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        event({ seq: 0, kind: 'tool-call', payload: { toolCallId: 'c1', toolName: 'web_search' } }),
        event({ seq: 1, kind: 'turn-end', payload: { outcome: 'paused' } })
      ]
    })
    expect(rowsOf(items, 0).callWithoutResult).toBe(true)
  })

  it('这一轮还在跑（没有 turn-end）→ 不许说「中途停了」', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [event({ seq: 0, kind: 'tool-call', payload: { toolCallId: 'c1', toolName: 'web_search' } })]
    })
    expect(rowsOf(items, 0).callWithoutResult).toBe(false)
  })

  it('同一 toolCallId 有结果 → 不是缺失', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        event({ seq: 0, kind: 'tool-call', payload: { toolCallId: 'c1' } }),
        event({ seq: 1, kind: 'tool-result', payload: { toolCallId: 'c1', status: 'ok' } }),
        event({ seq: 2, kind: 'turn-end', payload: { outcome: 'success' } })
      ]
    })
    expect(rowsOf(items, 0).callWithoutResult).toBe(false)
  })
})

describe('时间线派生：审批四态', () => {
  const request = (overrides: Partial<AgentSessionEventWire> = {}) =>
    event({
      kind: 'approval',
      payload: { phase: 'request', approvalId: 'a1', toolCallId: 'c1', toolName: 'write_file' },
      ...overrides
    })

  it('只有请求没有裁决 → 等待你确认', () => {
    const items = buildAgentProcessTimeline({ hasOlderEpoch: false, events: [request({ seq: 0 })] })
    expect(rowsOf(items, 0).approval).toEqual({ kind: 'waiting' })
  })

  it('裁决是 timeout → 单独一档，绝不并进「你拒绝了」', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        request({ seq: 0 }),
        event({
          seq: 1,
          kind: 'approval',
          payload: { phase: 'decision', approvalId: 'a1', decision: 'deny', decidedBy: 'timeout' },
          createdAt: '2026-12-03T09:00:30.000Z'
        })
      ]
    })
    const approval = rowsOf(items, 1).approval
    expect(approval).toMatchObject({ kind: 'decided', decision: 'deny', decidedBy: 'timeout', waitedMs: 30_000 })
  })

  it('读者批准：带上等了多久（两端都有才给）', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        request({ seq: 0 }),
        event({
          seq: 1,
          kind: 'approval',
          payload: { phase: 'decision', approvalId: 'a1', decision: 'allow', decidedBy: 'user' },
          createdAt: '2026-12-03T09:00:07.000Z'
        })
      ]
    })
    expect(rowsOf(items, 1).approval).toMatchObject({ decision: 'allow', decidedBy: 'user', waitedMs: 7000 })
  })

  it('手机通道收口也记成已裁决，裁决者是 channel 不是读者', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        request({ seq: 0 }),
        event({
          seq: 1,
          kind: 'approval',
          payload: { phase: 'decision', approvalId: 'a1', decision: 'deny', decidedBy: 'channel' }
        })
      ]
    })
    expect(rowsOf(items, 1).approval).toMatchObject({ decision: 'deny', decidedBy: 'channel' })
  })
})

describe('时间线派生：不认识的一步 / 分段 / 折起', () => {
  it('有 N 步不认识：先给一条汇总，再照常逐行列出', () => {
    const items = buildAgentProcessTimeline({
      hasOlderEpoch: false,
      events: [
        event({ seq: 0, kind: 'unknown', payload: { chunkType: 'chunk-a' } }),
        event({ seq: 1, kind: 'unknown', payload: { chunkType: 'chunk-b' } })
      ]
    })
    const summary = items.find((item) => item.type === 'unknown-summary')
    expect(summary).toMatchObject({ count: 2, chunkTypes: ['chunk-a', 'chunk-b'] })
    expect(items.filter((item) => item.type === 'row')).toHaveLength(2)
  })

  it('没有更早的段就不画「运行时重启过」', () => {
    const withOlder = buildAgentProcessTimeline({ hasOlderEpoch: true, events: [event()] })
    const without = buildAgentProcessTimeline({ hasOlderEpoch: false, events: [event()] })
    expect(withOlder[0]).toEqual({ type: 'epoch-break' })
    expect(without[0]?.type).toBe('row')
  })

  it(`连续 ${PROCESS_FOLD_THRESHOLD} 条工具行折成一行，N 按 seq 区间算`, () => {
    const events = Array.from({ length: PROCESS_FOLD_THRESHOLD }, (_, index) =>
      event({
        seq: index,
        kind: index % 2 === 0 ? 'tool-call' : 'tool-result',
        payload: index % 2 === 0
          ? { toolCallId: `c${index}` }
          : { toolCallId: `c${index - 1}`, status: 'ok' }
      })
    )
    const items = buildAgentProcessTimeline({ hasOlderEpoch: false, events })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      type: 'folded',
      fromSeq: 0,
      toSeq: PROCESS_FOLD_THRESHOLD - 1,
      count: PROCESS_FOLD_THRESHOLD
    })
  })

  it('不到阈值不折；有调用无结果那一行也不折进去（那是必须看见的事实）', () => {
    const short = Array.from({ length: PROCESS_FOLD_THRESHOLD - 1 }, (_, index) =>
      event({ seq: index, kind: 'tool-result', payload: { toolCallId: `c${index}`, status: 'ok' } })
    )
    expect(buildAgentProcessTimeline({ hasOlderEpoch: false, events: short })).toHaveLength(PROCESS_FOLD_THRESHOLD - 1)

    const withOrphan = [
      ...Array.from({ length: PROCESS_FOLD_THRESHOLD }, (_, index) =>
        event({ seq: index, kind: 'tool-call', payload: { toolCallId: `c${index}` } })
      ),
      event({ seq: PROCESS_FOLD_THRESHOLD, kind: 'turn-end', payload: { outcome: 'paused' } })
    ]
    const items = buildAgentProcessTimeline({ hasOlderEpoch: false, events: withOrphan })
    expect(items.some((item) => item.type === 'folded')).toBe(false)
  })
})
