import '@products/market-intelligence/service/intelligence/agent-hall/registerProductAgentHallPorts'
/**
 * 祖师爷频道应答 → 统一工作记录（2026-12-18）：真实 store + 真实运行时回调 + 真实协调器，
 * 模拟一条频道消息应答后，工作记录有 start → 终态（成功/失败带原因），且事件叫醒读方。
 */
import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { ChannelInboundExecutionCoordinator } from '@platform/channels/ChannelInboundExecutionCoordinator'
import { createChannelDispatchWorkLog, channelDispatchWorkKey } from '@platform/desktop/main/channelDispatchWorkLog'
import { readHallLines, resetHallStreamForTests } from '@platform/agent-hall/runtime/hallStreamLog'
import { resetWorkRecordRuntimeForTests } from '@platform/agent-hall/runtime/records'

import { createWorkLogStore } from '@platform/agent-hall'

const claim = {
  workItemId: 'work-a',
  receiptId: 'receipt-a',
  channelId: 'channel-a',
  dispatchId: 'dispatch-a',
  generation: 1,
  leaseToken: 'lease-a',
  leaseExpiresAt: '2026-07-19T01:00:00.000Z'
}

afterEach(() => {
  resetHallStreamForTests()
  resetWorkRecordRuntimeForTests()
})

function build(answer: () => Promise<unknown>, failureText?: string) {
  const events: unknown[] = []
  const store = createWorkLogStore(new DatabaseSync(':memory:'), {
    emitAppended: (payload) => events.push(payload)
  })
  const runs = {
    get: vi.fn(() => null),
    start: vi.fn(() => true),
    complete: vi.fn(),
    fail: vi.fn(),
    markResult: vi.fn()
  }
  const delivery = { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) }
  const coordinator = new ChannelInboundExecutionCoordinator({
    inbound: {
      admitDispatch: vi.fn(() => ({
        ...claim,
        conversationId: 'conversation-a',
        ciphertext: new TextEncoder().encode('{"text":"在吗"}'),
        keyRef: 'ref',
        keyRevision: 1
      })),
      getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
      finalizeDispatch: vi.fn(() => true),
      renewDispatchLease: vi.fn((value) => value)
    } as never,
    delivery: delivery as never,
    cipher: {
      decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext,
      encrypt: async () => ({ ciphertext: new Uint8Array([1]), keyRef: 'ref', keyRevision: 1 })
    } as never,
    runs: runs as never,
    workLog: createChannelDispatchWorkLog(),
    ...(failureText === undefined ? {} : { failureText: () => failureText }),
    answerSource: {
      plan: () => ({ conversationKey: 'hash-a', execAllowed: true }),
      answer: answer as never
    }
  })
  return { store, coordinator, events }
}

describe('祖师爷 · 频道应答写入工作记录', () => {
  it('应答成功：workKey 下 start(running) → finish(succeeded)，并叫醒读方', async () => {
    const { store, coordinator, events } = build(async () => ({ ok: true, text: '回答' }))
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    const detail = store.detail(channelDispatchWorkKey('dispatch-a'))
    expect(detail.items.map((item) => item.status)).toEqual(['running', 'succeeded'])
    expect(detail.items.map((item) => item.actorKey)).toEqual(['channel-bot', 'channel-bot'])
    // 固定角色写入不带 token / handoff：列表隐藏它们不会让今日用量与连线静默变小。
    expect(detail.items.every((item) => item.tokens === undefined && item.handoffTo === undefined && item.acceptedFrom === undefined)).toBe(true)
    expect(detail.items[0]?.titleKey).toBe('workLog.hall.channelReply')
    // 两条记录都发出 appended 叫醒（首页/殿随事件刷新）。
    expect(events.length).toBe(2)
    // 固定角色的动作不进任务列表（用户 2026-12-18 决定）：running/failed 也不留。
    expect(store.list({ reportableOnly: true }).items.some((item) => item.workKey === channelDispatchWorkKey('dispatch-a'))).toBe(false)
    // 只是列表隐藏：工作记录仍在（详情与全量读口照旧能读）。
    expect(store.list({ reportableOnly: false, includeUnproductive: true }).items.some((item) => item.workKey === channelDispatchWorkKey('dispatch-a'))).toBe(true)
    // zsh 流水也有动作（由写入顺带写，不随列表隐藏而删）。
    expect(readHallLines().map((line) => line.text)).toContainEqual(expect.stringContaining('频道应答'))
  })

  it('应答失败（超时）：start(running) → fail(failed)，payload 带原因码与原因句', async () => {
    const { store, coordinator } = build(
      async () => ({ ok: false, kind: 'timeout', detail: 'took too long' }),
      '这次等太久没等到回答，可以再发一次。'
    )
    await expect(coordinator.execute(claim)).resolves.toBe('failed')
    const detail = store.detail(channelDispatchWorkKey('dispatch-a'))
    expect(detail.items.map((item) => item.status)).toEqual(['running', 'failed'])
    expect(detail.items.at(-1)?.payload).toEqual({
      reason: 'dispatch-dsbot-timeout',
      detail: '这次等太久没等到回答，可以再发一次。'
    })
  })
})
