import { describe, expect, it, vi } from 'vitest'

import { createChannelLateReplyDelivery, lateReplySourceId } from './channelLateReply'

/**
 * 迟到回复：派发结束后同一会话又产出的 bot 文本，要能回到发起它的那条频道会话。
 *
 * 四条边界（用户 2026-12-09）：
 * a 派发结束 + 新 bot 文本 → 发一条（只一条）
 * b 同一 turn 重复上报 → 不重复投递（投递层 claim 重放记为 duplicate）
 * c 有活跃派发时 → 不走这条路（由那次派发自己的回复负责，防双发）
 * d 不是该频道发起的会话 → 不投递（不猜聊天）
 */
const conversation = { channelId: 'channel-a', conversationId: 'conversation-a', agentId: 'agent-a' }

function harness(options: {
  conversation?: typeof conversation | null
  active?: boolean
  results?: Array<{ status: 'delivered' | 'failed'; errorCode?: string | null; replayed?: boolean }>
} = {}) {
  const deliver = vi.fn(async () => {
    const next = options.results?.shift()
    return {
      status: next?.status ?? 'delivered',
      attemptId: 'attempt-1',
      errorCode: next?.errorCode ?? null,
      ...(next?.replayed === true ? { replayed: true } : {})
    } as never
  })
  const log = vi.fn()
  const delivery = createChannelLateReplyDelivery({
    findConversation: () => (options.conversation === undefined ? conversation : options.conversation),
    hasActiveDispatch: () => options.active === true,
    deliver: deliver as never,
    log
  })
  return { delivery, deliver, log }
}

const event = { conversationKey: 'hash-a', text: '巳蛇写好的帖子正文', turnId: 'turn-9' }

describe('channel late reply delivery', () => {
  it('a) 派发结束后同一会话再产出一段文本 → 发一条', async () => {
    const { delivery, deliver } = harness()
    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'delivered' })
    expect(deliver).toHaveBeenCalledWith(expect.objectContaining({
      channelId: 'channel-a',
      conversationId: 'conversation-a',
      agentId: 'agent-a',
      // 单一出口 + 幂等键由 turnId 派生（同一个 turn 不会变成两条）。
      source: 'agent-notify',
      sourceId: lateReplySourceId('turn-9'),
      text: '巳蛇写好的帖子正文'
    }))
  })

  it('b) 同一个 turn 重复上报 → duplicate，不再发第二遍', async () => {
    const { delivery } = harness({ results: [{ status: 'delivered', replayed: true }] })
    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'duplicate' })
  })

  it('c) 有活跃派发时 → 跳过，交给那次派发的回复', async () => {
    const { delivery, deliver } = harness({ active: true })
    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'skipped', reason: 'active-dispatch' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('d) 找不到该频道发起的会话 → 不发（不猜聊天）', async () => {
    const { delivery, deliver } = harness({ conversation: null })
    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'skipped', reason: 'unknown-conversation' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('发送失败时把投递层的真码原样带出，不折成一句「发送失败」', async () => {
    const { delivery } = harness({ results: [{ status: 'failed', errorCode: 'delivery-rate-limited' }] })
    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'failed', code: 'delivery-rate-limited' })
  })
})
