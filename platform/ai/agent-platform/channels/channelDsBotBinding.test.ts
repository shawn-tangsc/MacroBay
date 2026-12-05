import { describe, expect, it } from 'vitest'

import {
  decideChannelDsBotRoute,
  normalizeChannelDsBotConfig,
  withChannelDsBotBot,
  withChannelDsBotLocal
} from './channelDsBotBinding'

/**
 * 频道 → 旁路 bot 的路由。两条是架构师 2026-12-05 审出的硬要求：
 * 会话键按聊天（conversationHash），以及每个频道能切回本地。
 */
describe('channel → ds-bot routing', () => {
  it('keys the session by the per-chat hash, never by channelId', () => {
    const decision = decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'hash-direct' })
    expect(decision).toEqual({ kind: 'dsbot', conversationKey: 'hash-direct' })
    // 同一个频道里另一个聊天 → 另一条会话（不会串上下文）。
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'hash-group' }))
      .toEqual({ kind: 'dsbot', conversationKey: 'hash-group' })
  })

  it('falls back to the local agent when there is no per-chat key, instead of inventing channelId', () => {
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: null }))
      .toEqual({ kind: 'local', reason: 'no-conversation-key' })
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: '   ' }))
      .toEqual({ kind: 'local', reason: 'no-conversation-key' })
  })

  it('lets one channel switch back to the local agent without touching the others', () => {
    const config = withChannelDsBotLocal({}, 'channel-a', true)
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1', config }))
      .toEqual({ kind: 'local', reason: 'switch-off' })
    expect(decideChannelDsBotRoute({ channelId: 'channel-b', conversationHash: 'h2', config }))
      .toEqual({ kind: 'dsbot', conversationKey: 'h2' })
    // 打开回去 = 删掉这条覆盖，默认仍是走旁路。
    expect(withChannelDsBotLocal(config, 'channel-a', false)).toEqual({})
  })

  it('routes a channel to its own bot without changing the session key', () => {
    const config = withChannelDsBotBot({}, 'channel-a', '寅虎')
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1', config }))
      .toEqual({ kind: 'dsbot', conversationKey: 'h1', botName: '寅虎' })
    expect(withChannelDsBotBot(config, 'channel-a', null)).toEqual({})
  })

  it('normalizes junk out of the stored config instead of trusting it', () => {
    expect(normalizeChannelDsBotConfig({
      ' ': { local: true },
      'channel-a': { local: 'yes', botName: 42 },
      'channel-b': { botName: ' 卯兔 ' }
    })).toEqual({ 'channel-b': { botName: '卯兔' } })
  })
})
