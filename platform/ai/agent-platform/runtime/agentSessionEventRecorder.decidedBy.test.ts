import { describe, expect, it } from 'vitest'

import type { NewAgentSessionEvent } from '../repositories/agentSessionEvents'
import {
  AgentSessionEventRecorder,
  agentSessionApprovalDecidedByValues,
  isAgentSessionApprovalDecidedBy,
  type AgentSessionApprovalDecisionInput
} from './agentSessionEventRecorder'

/**
 * `approval.payload.decidedBy` 的闭集（§7.3）。
 *
 * 这两条用例的价值在**反向**：把闭集换成只到 `runtime-dispose` 的旧四值，
 * 第一条（timeout）立刻红；把校验删掉，第二条（auto）立刻红。
 * 没有它们，「超时被画成你拒绝了」这件事在账本里看不出来。
 */
const NOW = '2026-12-03T00:00:00.000Z'

function createRecorder(written: NewAgentSessionEvent[]): AgentSessionEventRecorder {
  return new AgentSessionEventRecorder({
    append: (events) => {
      written.push(...events)
      return { inserted: events.length, skipped: 0 }
    },
    now: () => NOW,
    createEpoch: () => 'epoch-1'
  })
}

function decision(overrides: Partial<AgentSessionApprovalDecisionInput> = {}): AgentSessionApprovalDecisionInput {
  return {
    sessionId: 'session-1',
    turnId: 'turn-1',
    approvalId: 'approval-1',
    toolCallId: 'call-1',
    toolName: 'write_file',
    decision: 'deny',
    source: 'user',
    message: 'timed out',
    ...overrides
  }
}

describe('审批裁决者闭集', () => {
  it("写 timeout 通过：超时按拒绝处理，但裁决者不是读者", () => {
    const written: NewAgentSessionEvent[] = []
    const recorder = createRecorder(written)

    recorder.recordApprovalDecision(decision({ source: 'timeout' }))

    expect(written).toHaveLength(1)
    expect(written[0]?.kind).toBe('approval')
    expect(written[0]?.payload).toMatchObject({
      phase: 'decision',
      decision: 'deny',
      decidedBy: 'timeout',
      message: 'timed out'
    })
    expect(isAgentSessionApprovalDecidedBy('timeout')).toBe(true)
    expect(agentSessionApprovalDecidedByValues).toContain('timeout')
  })

  it('闭集外的值一律拒写：写 auto 直接拒绝，且一行都不落', () => {
    const written: NewAgentSessionEvent[] = []
    const recorder = createRecorder(written)

    expect(() =>
      recorder.recordApprovalDecision(decision({ source: 'auto' as never }))
    ).toThrowError(/agent-session-approval-decided-by-not-allowed: auto/)
    expect(written).toEqual([])
    expect(isAgentSessionApprovalDecidedBy('auto')).toBe(false)
  })
})
