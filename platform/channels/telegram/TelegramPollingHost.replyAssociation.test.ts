import { describe, expect, it, vi } from 'vitest'

import type { ChannelInboundRequest } from '../ChannelInboundContracts'
import type { ChannelInboundService } from '../ChannelInboundService'
import type { TelegramApiClient } from './TelegramApiClient'
import type { TelegramOffsetRepository } from './TelegramOffsetRepository'
import { TelegramPollingHost } from './TelegramPollingHost'

/**
 * 整条链：真实形状的 update（带 reply_to_message）→ 归一化 → **轮询宿主组装入站事实**。
 *
 * 2026-12-07 真机：用户确实长按回复了，Telegram 也给了引用条，可我们的诊断日志是
 * `hasReplyTo:false`。根因是适配器组装 facts 时没把这两个字段带过去——归一化那层是对的，
 * 丢在 `TelegramPollingHost` 的 `inbound.receive({...})` 那一段。
 */
function harness(update: Record<string, unknown>) {
  const received: ChannelInboundRequest[] = []
  const timers: Array<() => void> = []
  const host = new TelegramPollingHost({
    channelId: 'channel-1',
    generation: 1,
    inbound: {
      receive: async (request: ChannelInboundRequest) => {
        received.push(request)
        return { disposition: 'accepted' as const }
      }
    } as unknown as ChannelInboundService,
    offsets: {
      get: () => 0,
      auditIfCurrent: () => true,
      commitIfCurrent: () => true
    } as unknown as TelegramOffsetRepository,
    api: {
      updates: vi.fn(async () => ({ ok: true as const, value: [update] }))
    } as unknown as TelegramApiClient,
    isCurrent: () => true,
    signal: new AbortController().signal,
    now: () => 1_000,
    setTimeout: (callback: () => void) => { timers.push(callback); return 0 as unknown as ReturnType<typeof setTimeout> },
    clearTimeout: () => {}
  })
  return {
    host,
    received,
    async pump(): Promise<void> {
      host.start()
      const next = timers.shift()
      expect(next).toBeDefined()
      next?.()
      for (let turn = 0; turn < 50 && received.length === 0; turn += 1) await Promise.resolve()
    }
  }
}

describe('telegram polling host: reply association', () => {
  it('carries reply_to_message through to the inbound facts (id and quoted text)', async () => {
    const chain = harness({
      update_id: 900,
      message: {
        message_id: 901,
        chat: { id: 42, type: 'private' },
        from: { id: 7, first_name: 'T' },
        text: '这条消息的 url 是啥？',
        reply_to_message: {
          message_id: 450,
          text: '12/07 18:30 发布 · 英国央行副行长发表讲话',
          from: { id: 8, is_bot: true }
        }
      }
    })
    await chain.pump()

    const facts = chain.received[0]
    expect(facts?.replyToProviderMessageId).toBe('450')
    expect(facts?.replyToProviderText).toContain('英国央行副行长')
  })

  it('leaves both fields absent for a plain message', async () => {
    const chain = harness({
      update_id: 901,
      message: { message_id: 902, chat: { id: 42, type: 'private' }, from: { id: 7 }, text: '普通一句' }
    })
    await chain.pump()

    const facts = chain.received[0]
    expect(facts).not.toHaveProperty('replyToProviderMessageId')
    expect(facts).not.toHaveProperty('replyToProviderText')
  })
})
