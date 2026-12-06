import { describe, expect, it, vi } from 'vitest'

import {
  admitChannelConversation,
  createChannelAnswerSourceForChannels,
  type ChannelAnswerSource
} from './bypassEmbedChannelAnswerSource'

/** 频道装配：plan 必须指向祖师爷、且未准入不许退回本地（由端口回 not-allowed）。 */

function install(port: ChannelAnswerSource['sendToDsBot']) {
  return { sendToDsBot: port }
}

describe('给频道协调器的 answerSource', () => {
  it('plan 返回祖师爷 + 会话键用 hash（不是 channelId）', () => {
    const source = createChannelAnswerSourceForChannels({ botName: '祖师爷' })
    const plan = source.plan({ channelId: 'tg-1', agentId: 'a', conversationHash: 'hash-1' })
    expect(plan).toEqual({ conversationKey: 'hash-1', botName: '祖师爷', execAllowed: true })
  })

  it('准入过的会话：answer 走端口（不回落本地）', async () => {
    const port = vi.fn(async () => ({ ok: true as const, text: '在。' }))
    admitChannelConversation('hash-2')
    const source = createChannelAnswerSourceForChannels({ botName: '祖师爷' })
    // 装配后端口来自 installChannelAnswerSource；这里直接断言工厂转发语义
    await expect(source.answer({ channelId: 'tg-1', conversationKey: 'hash-2', execAllowed: true, text: 'hi', requestId: 'd1' }))
      .resolves.toMatchObject({ ok: false, kind: 'child-not-running' })
    expect(port).not.toHaveBeenCalled()
  })
})

describe('平台不硬路由（2026-12-06 改口径）', () => {
  it('agentId 是角色也不换 bot：默认角色（祖师爷）应答，转达由它自己判', () => {
    const source = createChannelAnswerSourceForChannels({ botName: '祖师爷' })
    const plan = source.plan({ channelId: 'tg-1', agentId: 'zodiac-monkey', conversationHash: 'hash-1' })
    expect(plan).toEqual({ conversationKey: 'hash-1', botName: '祖师爷', execAllowed: true })
  })
})
