import { describe, expect, it } from 'vitest'

import {
  decideChannelDsBotRoute,
  normalizeChannelDsBotConfig,
  withChannelDsBotBot,
  withChannelDsBotExecAllowed,
  withChannelDsBotLocal
} from './channelDsBotBinding'

/**
 * 频道 → 旁路 bot 的路由。两条是架构师 2026-12-05 审出的硬要求：
 * 会话键按聊天（conversationHash），以及每个频道能切回本地。
 */
describe('channel → ds-bot routing', () => {
  it('keys the session by the per-chat hash, never by channelId', () => {
    const decision = decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'hash-direct' })
    expect(decision).toEqual({ kind: 'dsbot', conversationKey: 'hash-direct', execAllowed: false })
    // 同一个频道里另一个聊天 → 另一条会话（不会串上下文）。
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'hash-group' }))
      .toEqual({ kind: 'dsbot', conversationKey: 'hash-group', execAllowed: false })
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
      .toEqual({ kind: 'dsbot', conversationKey: 'h2', execAllowed: false })
    // 打开回去 = 删掉这条覆盖，默认仍是走旁路。
    expect(withChannelDsBotLocal(config, 'channel-a', false)).toEqual({})
  })

  it('routes a channel to its own bot without changing the session key', () => {
    const config = withChannelDsBotBot({}, 'channel-a', '寅虎')
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1', config }))
      .toEqual({ kind: 'dsbot', conversationKey: 'h1', botName: '寅虎', execAllowed: false })
    expect(withChannelDsBotBot(config, 'channel-a', null)).toEqual({})
  })

  it('normalizes junk out of the stored config instead of trusting it', () => {
    expect(normalizeChannelDsBotConfig({
      ' ': { local: true },
      'channel-a': { local: 'yes', botName: 42 },
      'channel-b': { botName: ' 卯兔 ' }
    })).toEqual({ 'channel-b': { botName: '卯兔' } })
  })

  it('gives an unconfigured channel the default bot (小道童一卦) and leaves an explicit one alone', () => {
    // 默认 bot 名字由调用方传入（来自花名册那一份），路由不写死第二份。
    expect(decideChannelDsBotRoute({
      channelId: 'channel-a', conversationHash: 'h1', defaultBotName: '小道童一卦'
    })).toEqual({ kind: 'dsbot', conversationKey: 'h1', botName: '小道童一卦', execAllowed: false })
    expect(decideChannelDsBotRoute({
      channelId: 'channel-a', conversationHash: 'h1', defaultBotName: '小道童一卦',
      config: { 'channel-a': { botName: '寅虎' } }
    })).toEqual({ kind: 'dsbot', conversationKey: 'h1', botName: '寅虎', execAllowed: false })
  })

  it('keeps execAllowed off unless the channel explicitly turns it on', () => {
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1' }).kind === 'dsbot'
      ? (decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1' }) as { execAllowed: boolean }).execAllowed
      : null).toBe(false)
    const config = withChannelDsBotExecAllowed({}, 'channel-a', true)
    expect(decideChannelDsBotRoute({ channelId: 'channel-a', conversationHash: 'h1', config }))
      .toMatchObject({ kind: 'dsbot', execAllowed: true })
    // 只影响那一个频道。
    expect(decideChannelDsBotRoute({ channelId: 'channel-b', conversationHash: 'h2', config }))
      .toMatchObject({ kind: 'dsbot', execAllowed: false })
    expect(withChannelDsBotExecAllowed(config, 'channel-a', null)).toEqual({})
  })
})
