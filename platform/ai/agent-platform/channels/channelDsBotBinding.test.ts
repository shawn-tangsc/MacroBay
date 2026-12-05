import { describe, expect, it } from 'vitest'

import {
  normalizeChannelDsBotOverrides,
  resolveChannelDsBotBinding,
  withChannelDsBotOverride
} from './channelDsBotBinding'

/**
 * 频道 → 旁路 bot 的映射。默认交给主 Bot（不在这里写死名字），一个频道一条会话。
 */
describe('channel → ds-bot binding', () => {
  it('defaults to the port’s own default bot and keys the session by channel', () => {
    // 不写死「小道童一卦」：默认是谁由端口那一份定义，这里只表达「用默认」。
    expect(resolveChannelDsBotBinding({ channelId: 'channel-a' })).toEqual({ conversationKey: 'channel-a' })
  })

  it('routes a channel to its own bot when an override exists, without changing the session key', () => {
    expect(resolveChannelDsBotBinding({
      channelId: 'channel-a',
      overrides: { 'channel-a': '寅虎' }
    })).toEqual({ botName: '寅虎', conversationKey: 'channel-a' })
    // 没被覆盖的频道仍走默认。
    expect(resolveChannelDsBotBinding({ channelId: 'channel-b', overrides: { 'channel-a': '寅虎' } }))
      .toEqual({ conversationKey: 'channel-b' })
  })

  it('treats empty names as “no override” instead of an alias with no target', () => {
    expect(normalizeChannelDsBotOverrides({ 'channel-a': '', ' ': 'x', 'channel-b': 42 })).toEqual({})
  })

  it('changes one override in one place, and null removes it', () => {
    const base = { 'channel-a': '寅虎' }
    const added = withChannelDsBotOverride(base, 'channel-b', '卯兔')
    expect(added).toEqual({ 'channel-a': '寅虎', 'channel-b': '卯兔' })
    // 不改入参（同一份表被两处读时不能悄悄变形）。
    expect(base).toEqual({ 'channel-a': '寅虎' })
    expect(withChannelDsBotOverride(added, 'channel-b', null)).toEqual({ 'channel-a': '寅虎' })
  })
})
