import { describe, expect, it, vi } from 'vitest'

import { ChannelInboundExecutionCoordinator } from '../../channels/ChannelInboundExecutionCoordinator'
import { createChannelReplyContext } from './channelReplyContextAssembly'

/**
 * 装配级：带 replyTo 的入站 → coordinator 收到的模型输入里应当有
 * 「来源角色 + 时刻 + 原文（在 EXTERNAL_UNTRUSTED_CONTENT 边界块内）」；
 * 解析不到时是 unresolved 那句，且 run 仍然 completed。
 */
const claim = { workItemId: 'work-a', receiptId: 'receipt-a', channelId: 'channel-a', dispatchId: 'dispatch-a', generation: 1, leaseToken: 'lease-a', leaseExpiresAt: '2026-07-19T01:00:00.000Z' }

function coordinatorWith(replyContext: (input: { channelId: string; replyToProviderMessageId: string; replyToFromBot?: boolean }) => Promise<{ kind: 'resolved' | 'unresolved'; text: string; lookup: 'push-record' | 'not-recorded' | 'missing' }>, payload: string) {
  const runtime = { sendMessage: vi.fn(async (_request: { text: string }) => ({ assistantMessage: { data: { parts: [{ type: 'text', text: 'ok' }] } } })) }
  const answerSource = {
    plan: () => ({ conversationKey: 'hash-a', execAllowed: false }),
    answer: async ({ text, requestId }: { text: string; requestId: string }) => {
      await runtime.sendMessage({ text })
      return { ok: true as const, text: 'ok' }
    }
  }
  const onReplyTarget = vi.fn()
  const inbound = {
    admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(payload), keyRef: 'ref', keyRevision: 1 })),
    getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
    finalizeDispatch: vi.fn(() => true),
    renewDispatchLease: vi.fn((value) => value),
    dispatchConversationId: vi.fn(() => 'conversation-a')
  }
  const coordinator = new ChannelInboundExecutionCoordinator({
    inbound: inbound as never,
    delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
    cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
    answerSource: answerSource as never,
    replyContext,
    onReplyTarget
  })
  return { coordinator, runtime, onReplyTarget }
}

const payloadWithReply = '{"text":"这条怎么看？","providerUserKey":"u","providerMessageKey":null,"attachments":[],"replyToProviderMessageId":"450"}'

describe('channel reply context assembly', () => {
  /**
   * 引用推送 → 素材块里带**结构化**素材 id（2026-12-14）：生成帖子那条路要拿它回取原文，
   * 以前只能从正文里认「素材 id：」那行，认不到就整单缺 id。
   */
  it('把推送记录里的素材 id 原样交给这一轮的素材', async () => {
    const build = createChannelReplyContext({
      findSource: async () => ({
        agentId: 'zodiac-monkey',
        text: '收到 Binance 一条看空比特币的条目。',
        sourceItemId: 'item-binance-square-news:398483682207362'
      }),
      agentNameOf: async () => '申猴 · 情报黑市',
      getLanguage: async () => 'zh-CN'
    })
    const context = await build({ channelId: 'channel-a', replyToProviderMessageId: '450' })
    expect(context.material?.itemId).toBe('item-binance-square-news:398483682207362')
    // 老记录（没有这个字段）就是没有：不编一个，也不从正文里抠。
    const legacy = createChannelReplyContext({
      findSource: async () => ({ agentId: 'zodiac-monkey', text: '旧推送正文' }),
      agentNameOf: async () => '申猴 · 情报黑市',
      getLanguage: async () => 'zh-CN'
    })
    expect((await legacy({ channelId: 'channel-a', replyToProviderMessageId: '450' })).material?.itemId).toBeUndefined()
  })

  it('resolves the role, its name, the time and the quoted original — wrapped, not bare', async () => {
    const replyContext = createChannelReplyContext({
      findSource: async () => ({
        agentId: 'zodiac-monkey',
        text: '收到 Binance 一条看空比特币的条目。',
        sentAt: '2026-12-06 18:43'
      }),
      agentNameOf: async () => '申猴 · 情报黑市',
      getLanguage: async () => 'zh-CN'
    })
    const { coordinator, runtime, onReplyTarget } = coordinatorWith(replyContext, payloadWithReply)

    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    const text = (runtime.sendMessage.mock.calls[0]?.[0] as { text: string }).text
    expect(text).toContain('申猴 · 情报黑市')
    expect(text).toContain('2026-12-06 18:43')
    expect(text).toContain('收到 Binance 一条看空比特币的条目。')
    // 原文必须在外部内容边界块内，且边界出现在引文之前。
    expect(text).toContain('EXTERNAL_UNTRUSTED_CONTENT')
    expect(text.indexOf('SECURITY NOTICE')).toBeLessThan(text.indexOf('收到 Binance'))
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'resolved', replyToProviderMessageId: '450', lookup: 'push-record', hasQuotedText: true })
  })

  it('hands the quoted text to the model even when the role cannot be found', async () => {
    const replyContext = createChannelReplyContext({
      findSource: async () => null,
      agentNameOf: async () => undefined,
      getLanguage: async () => 'zh-CN'
    })
    const { coordinator, runtime } = coordinatorWith(replyContext, payloadWithReply)
    // 入站带来的被引用原文（Telegram 随 reply_to_message 给）。
    const inboundPayload = '{"text":"告诉我 url","providerUserKey":"u","providerMessageKey":null,"attachments":[],"replyToProviderMessageId":"450","replyToProviderText":"Eurostat · https://ec.europa.eu/eurostat"}'
    const withQuote = coordinatorWith(replyContext, inboundPayload)
    await expect(withQuote.coordinator.execute(claim)).resolves.toBe('completed')
    const text = (withQuote.runtime.sendMessage.mock.calls[0]?.[0] as { text: string }).text
    expect(text).toContain('查不到')
    expect(text).toContain('https://ec.europa.eu/eurostat')
    expect(text).toContain('EXTERNAL_UNTRUSTED_CONTENT')
    void runtime
  })

  it('says “cannot find the source” but still answers', async () => {
    const replyContext = createChannelReplyContext({
      findSource: async () => null,
      agentNameOf: async () => undefined,
      getLanguage: async () => 'zh-CN'
    })
    const { coordinator, runtime, onReplyTarget } = coordinatorWith(replyContext, payloadWithReply)

    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect((runtime.sendMessage.mock.calls[0]?.[0] as { text: string }).text).toContain('查不到')
    // 这条 payload 里没有「被引用者是不是本 bot」这个事实 → 判不了归属，记 missing（真缺口），
    // 不是笼统一句「查不到」。
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'unresolved', replyToProviderMessageId: '450', lookup: 'missing', hasQuotedText: false })
  })

  it('被引用那条是我们自己发的（普通回答/成稿）→ lookup=not-recorded：预期内，不是缺口', async () => {
    const replyContext = createChannelReplyContext({
      findSource: async () => null,
      agentNameOf: async () => undefined,
      getLanguage: async () => 'zh-CN'
    })
    const payload = '{"text":"改一下","providerUserKey":"u","providerMessageKey":null,"attachments":[],"replyToProviderMessageId":"1037","replyToFromBot":true}'
    const { coordinator, onReplyTarget } = coordinatorWith(replyContext, payload)
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(onReplyTarget).toHaveBeenCalledWith({ kind: 'unresolved', replyToProviderMessageId: '1037', lookup: 'not-recorded', hasQuotedText: false })
  })

  it('asks the lookup with the reader’s language, and the hash-less channel is not involved', async () => {
    const findSource = vi.fn(async () => null)
    const replyContext = createChannelReplyContext({
      findSource,
      agentNameOf: async () => undefined,
      getLanguage: async () => 'en-US'
    })
    await replyContext({ channelId: 'channel-a', replyToProviderMessageId: '450' })
    expect(findSource).toHaveBeenCalledWith({ channelId: 'channel-a', providerMessageId: '450', language: 'en-US' })
  })
})

describe('被引用正文要在「问答案之前」落到在飞记录（2026-12-11）', () => {
  it('解析到推送记录 → ask_bot 在被调用那一刻能读到 { text, sourceAgentId, sentAt, lookup }', async () => {
    const { currentChannelTurnMaterial, forgetInFlightChannelTurns } = await import('../../channels/currentChannelTurn')
    forgetInFlightChannelTurns()
    const replyContext = createChannelReplyContext({
      findSource: async () => ({
        agentId: 'zodiac-dog',
        text: '戌狗 · 合约赌坊 刚刚触发：费率符号…\n\n费率 0.012%，持仓量 12,300 BTC',
        title: '戌狗 · 合约赌坊 刚刚触发：费率符号…',
        body: '费率 0.012%，持仓量 12,300 BTC',
        sentAt: '2026-12-11 06:15'
      }),
      agentNameOf: async () => '戌狗 · 合约赌坊',
      getLanguage: async () => 'zh-CN'
    })
    let seen: unknown = null
    const coordinator = new ChannelInboundExecutionCoordinator({
      inbound: {
        admitDispatch: vi.fn(() => ({ ...claim, conversationId: 'conversation-a', ciphertext: new TextEncoder().encode(payloadWithReply), keyRef: 'ref', keyRevision: 1 })),
        getConversationBinding: vi.fn(() => ({ agentId: 'agent-a', sessionId: 'session-a', conversationHash: 'hash-a' })),
        finalizeDispatch: vi.fn(() => true),
        renewDispatchLease: vi.fn((value) => value),
        dispatchConversationId: vi.fn(() => 'conversation-a')
      } as never,
      delivery: { deliverStreamFinal: vi.fn(async () => ({ status: 'delivered' })) } as never,
      cipher: { decrypt: async (input: { ciphertext: Uint8Array }) => input.ciphertext } as never,
      replyContext,
      onReplyTarget: () => undefined,
      answerSource: {
        plan: () => ({ conversationKey: 'hash-a', execAllowed: true }),
        // 这一句就是 ask_bot 被调用的时刻：它读到的是在飞记录里的素材。
        answer: async () => { seen = currentChannelTurnMaterial(); return { ok: true, text: '成稿' } }
      }
    })
    await expect(coordinator.execute(claim)).resolves.toBe('completed')
    expect(seen).toMatchObject({
      // 素材块要「标题 + 正文」：正文只给正文，不拿标题行冒充。
      title: '戌狗 · 合约赌坊 刚刚触发：费率符号…',
      text: '费率 0.012%，持仓量 12,300 BTC',
      sourceAgentId: 'zodiac-dog',
      sourceAgentName: '戌狗 · 合约赌坊',
      sentAt: '2026-12-11 06:15',
      lookup: 'push-record'
    })
    // 答完就销账：下一轮不会读到上一轮的素材。
    expect(currentChannelTurnMaterial()).toBeNull()
  })
})
