import { describe, expect, it, vi } from 'vitest'

import {
  appendEvidencePartEnd, calendarEvidencePartPolicy, ensureEvidencePart, evidencePartOriginRefOf
} from './calendarEvidencePartSession'

/**
 * **一次任务一份独立上下文（part）**（架构师 2026-12-12，规范 §3.6）。
 *
 * 身份是 `requestKey@dispatchedAt`：同一尝试重放（时刻不变）落回同一条；重试/重派（时刻变）开新一条。
 * 开会话是旁路：开不出来就返回 undefined 并留一行具名日志，任务照跑。
 */
const requestKey = 'consensus|US|US.CPI.NSA.YOY|2026-11'
const dispatchedAt = '2026-12-12T07:01:04.000Z'

describe('取证 part：身份与旁路', () => {
  it('身份 = requestKey@dispatchedAt，两个键各管一件事', () => {
    expect(evidencePartOriginRefOf(requestKey, dispatchedAt)).toBe(`${requestKey}@${dispatchedAt}`)
  })

  it('同一尝试重放（时刻不变）→ 命中同一条，不新建第二条', async () => {
    const find = vi.fn(async () => ({ id: 'session-1', agentId: calendarEvidencePartPolicy.agentId }))
    const create = vi.fn(async () => ({ id: 'session-2', agentId: calendarEvidencePartPolicy.agentId }))
    const ports = { findAgentSessionByAutomationRef: find as never, createAgentSession: create as never }
    const first = await ensureEvidencePart(ports, { requestKey, dispatchedAt })
    const again = await ensureEvidencePart(ports, { requestKey, dispatchedAt })
    expect(first).toBe('session-1')
    expect(again, '重放不许长第二条').toBe('session-1')
    expect(create).not.toHaveBeenCalled()
  })

  it('重试（时刻变了）→ 开新的一条，任务身份不变', async () => {
    const created: string[] = []
    const find = vi.fn(async (_agentId: string, _originRef: string) => null)
    const create = vi.fn(async (input: { originRef?: string; description?: string }) => {
      created.push(input.originRef ?? '')
      return { id: `session-${created.length}`, agentId: calendarEvidencePartPolicy.agentId }
    })
    const ports = { findAgentSessionByAutomationRef: find as never, createAgentSession: create as never }
    const first = await ensureEvidencePart(ports, { requestKey, dispatchedAt })
    const retry = await ensureEvidencePart(ports,
      { requestKey, dispatchedAt: '2026-12-12T08:01:04.000Z' })

    expect([first, retry]).toEqual(['session-1', 'session-2'])
    expect(created).toEqual([`${requestKey}@${dispatchedAt}`, `${requestKey}@2026-12-12T08:01:04.000Z`])
    // 任务链仍按 requestKey 串：两条 part 的 requestKey 前缀相同。
    expect(new Set(created.map((originRef) => originRef.split('@')[0]))).toEqual(new Set([requestKey]))
  })

  it('端口没接 / 开会话抛错 → 旁路：返回 undefined 并留具名日志，不抛', async () => {
    const missingLog = vi.fn()
    expect(await ensureEvidencePart({ log: missingLog }, { requestKey, dispatchedAt })).toBeUndefined()
    expect(missingLog).toHaveBeenCalledWith('calendar.evidence-part.port-missing',
      expect.objectContaining({ originRef: `${requestKey}@${dispatchedAt}` }))

    const failedLog = vi.fn()
    const throwing = await ensureEvidencePart({
      findAgentSessionByAutomationRef: async () => null,
      createAgentSession: async () => { throw new Error('agent-store-unavailable') },
      log: failedLog
    }, { requestKey, dispatchedAt })
    expect(throwing).toBeUndefined()
    expect(failedLog).toHaveBeenCalledWith('calendar.evidence-part.create-failed',
      expect.objectContaining({ message: 'agent-store-unavailable' }))
  })

  it('收档：一条系统消息，含结果与依据；不含提示词与模型原文', async () => {
    const append = vi.fn(async () => ({}))
    await appendEvidencePartEnd({ appendAgentSessionMessages: append }, {
      sessionId: 'session-1', requestKey, succeeded: true,
      workLogKey: `web-backfill:consensus:us|US.CPI.NSA.YOY|2026-11`
    })
    const [call] = append.mock.calls[0] as unknown as [{ sessionId: string; messages: Array<{ role: string; data: { parts: Array<{ type: string; text?: string }> } }> }]
    expect(call.sessionId).toBe('session-1')
    expect(call.messages).toHaveLength(1)
    expect(call.messages[0].role).toBe('system')
    const text = call.messages[0].data.parts[0].text ?? ''
    expect(text).toContain('本任务结束')
    expect(text).toContain('成功')
    expect(text).toContain('web-backfill:consensus:')
  })
})
