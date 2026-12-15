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
  /** 每次问 hasActiveDispatch 依次返回的值（默认全按 options.active）。 */
  activeSequence?: boolean[]
  wait?: Readonly<{ attempts: number; intervalMs: number; sleep?: (ms: number) => Promise<void> }>
  results?: Array<{ status: 'delivered' | 'failed'; errorCode?: string | null; replayed?: boolean }>
} = {}) {
  const deliver = vi.fn(async (_input: { source?: string; sourceId?: string; text?: string }) => {
    const next = options.results?.shift()
    return {
      status: next?.status ?? 'delivered',
      attemptId: 'attempt-1',
      errorCode: next?.errorCode ?? null,
      ...(next?.replayed === true ? { replayed: true } : {})
    } as never
  })
  const log = vi.fn()
  const onDelivered = vi.fn()
  const sequence = [...(options.activeSequence ?? [])]
  const delivery = createChannelLateReplyDelivery({
    findConversation: () => (options.conversation === undefined ? conversation : options.conversation),
    hasActiveDispatch: () => (sequence.length > 0 ? sequence.shift() === true : options.active === true),
    deliver: deliver as never,
    log,
    onDelivered,
    // 默认给一个不消耗时间的策略：老用例的语义是「一次判定」，不是「等 30 秒」。
    activeDispatchWait: options.wait ?? { attempts: 1, intervalMs: 0, sleep: async () => undefined }
  })
  return { delivery, deliver, log, onDelivered }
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

describe('迟到回复：投递成功之后的通知', () => {
  it('delivered → onDelivered 恰好一次，带的是 delivered 这个事实', async () => {
    const { delivery, onDelivered } = harness()
    await delivery.deliver(event)

    expect(onDelivered).toHaveBeenCalledTimes(1)
    expect(onDelivered).toHaveBeenCalledWith({ state: 'delivered' })
  })

  it('重复 / 跳过 / 失败都不通知（通知的语义是「已经到手机了」）', async () => {
    const duplicate = harness({ results: [{ status: 'delivered', replayed: true }] })
    await duplicate.delivery.deliver(event)
    expect(duplicate.onDelivered).not.toHaveBeenCalled()

    const skipped = harness({ conversation: null })
    await skipped.delivery.deliver(event)
    expect(skipped.onDelivered).not.toHaveBeenCalled()

    const failed = harness({ results: [{ status: 'failed', errorCode: 'delivery-rate-limited' }] })
    await failed.delivery.deliver(event)
    expect(failed.onDelivered).not.toHaveBeenCalled()
  })

  it('通知自身抛错不影响这次投递的结果', async () => {
    const deliver = vi.fn(async () => ({ status: 'delivered', attemptId: 'a', errorCode: null }))
    const delivery = createChannelLateReplyDelivery({
      findConversation: () => conversation,
      hasActiveDispatch: () => false,
      deliver: deliver as never,
      onDelivered: () => { throw new Error('hook exploded') }
    })

    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'delivered' })
  })
})

describe('迟到回复：有活跃派发时不再直接丢弃', () => {
  it('派发落定后重试并投递（05:44:08 那条被吞的形态）', async () => {
    const { delivery, deliver, log } = harness({
      // 第一次问还在跑，第二次问已落定
      activeSequence: [true, false],
      wait: { attempts: 3, intervalMs: 10, sleep: async () => undefined }
    })

    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'delivered' })
    expect(deliver).toHaveBeenCalledTimes(1)
    expect(log.mock.calls.some(([name]) => name === 'channel.late-reply.dispatch-settled')).toBe(true)
  })

  it('ask_bot 直投带旁路参数：有活跃派发也立刻发一次（不等、不丢，留一行 bypassed）', async () => {
    const sleep = vi.fn(async () => undefined)
    const { delivery, deliver, log } = harness({
      active: true,
      wait: { attempts: 3, intervalMs: 10, sleep }
    })
    await expect(delivery.deliver({ ...event, turnId: 'askbot:r-1', skipActiveDispatch: true }))
      .resolves.toEqual({ state: 'delivered' })
    expect(deliver).toHaveBeenCalledTimes(1)
    // 没有等：祖师爷回合拖长时，这条不再被 skip:active-dispatch 吞掉。
    expect(sleep).not.toHaveBeenCalled()
    expect(log.mock.calls.some(([name]) => name === 'channel.late-reply.dispatch-gate-bypassed')).toBe(true)
  })

  it('旁路只对带参数的调用生效：feed 那条（没有参数）仍按旧规则等，到点活跃就 skipped', async () => {
    const { delivery, deliver } = harness({ active: true, wait: { attempts: 1, intervalMs: 0, sleep: async () => undefined } })
    await expect(delivery.deliver({ ...event, turnId: 'seq:847' })).resolves.toEqual({ state: 'skipped', reason: 'active-dispatch' })
    expect(deliver).not.toHaveBeenCalled()
  })

  it('到点仍然活跃才落 skipped:active-dispatch（有界，不会无限等）', async () => {
    const { delivery, deliver, log } = harness({
      active: true,
      wait: { attempts: 2, intervalMs: 10, sleep: async () => undefined }
    })

    await expect(delivery.deliver(event)).resolves.toEqual({ state: 'skipped', reason: 'active-dispatch' })
    expect(deliver).not.toHaveBeenCalled()
    expect(log.mock.calls.some(([name, fields]) =>
      name === 'channel.late-reply.skipped' && (fields as { reason?: string } | undefined)?.reason === 'active-dispatch')).toBe(true)
  })
})

describe('迟到回复：来源身份（2026-12-10）', () => {
  it('给 source → 逐字写进投递请求（不改写、不补前缀）', async () => {
    const { delivery, deliver } = harness()
    await expect(delivery.deliver({ ...event, source: { sourceType: 'agent-notify', sourceId: 'r-1' } }))
      .resolves.toEqual({ state: 'delivered' })
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ source: 'agent-notify', sourceId: 'r-1' })
  })

  it('不给 source → 维持现状（agent-notify + 由 turnId 派生）', async () => {
    const { delivery, deliver } = harness()
    await delivery.deliver(event)
    expect(deliver.mock.calls[0]?.[0]).toMatchObject({ source: 'agent-notify', sourceId: lateReplySourceId(event.turnId) })
  })

  it('成稿与署名各带自己的 sourceId → 两次投递各一条（不互相顶掉）', async () => {
    const { delivery, deliver } = harness()
    await delivery.deliver({ ...event, source: { sourceType: 'agent-notify', sourceId: 'r-1' } })
    await delivery.deliver({
      ...event,
      turnId: 'askbot:r-1:signature',
      source: { sourceType: 'agent-notify', sourceId: 'r-1:signature' }
    })
    expect(deliver).toHaveBeenCalledTimes(2)
    expect(deliver.mock.calls.map((call) => call[0]?.sourceId)).toEqual(['r-1', 'r-1:signature'])
  })

  it('闭集外的 sourceType → 拒，一条都不投（不许绕过内容去重）', async () => {
    const deliver = vi.fn(async (_input: { sourceId: string }) => ({ status: 'delivered', attemptId: 'attempt-1', errorCode: null }) as never)
    const logs: string[] = []
    const withLog = createChannelLateReplyDelivery({
      findConversation: () => conversation,
      hasActiveDispatch: () => false,
      deliver: deliver as never,
      log: (name) => logs.push(name),
      activeDispatchWait: { attempts: 1, intervalMs: 0, sleep: async () => undefined }
    })
    await expect(withLog.deliver({
      ...event,
      source: { sourceType: 'askbot-post' as never, sourceId: 'r-1' }
    })).resolves.toEqual({ state: 'failed', code: 'delivery-source-not-allowed' })
    expect(deliver).not.toHaveBeenCalled()
    expect(logs).toContain('channel.late-reply.failed')
  })
})
