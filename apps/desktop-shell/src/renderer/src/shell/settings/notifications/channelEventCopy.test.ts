import { describe, expect, it } from 'vitest'

import { resolveChannelEventTitle } from './channelEventCopy'

describe('channel event title resolution', () => {
  it('resolves platform event titles from the platform notification copy', () => {
    expect(resolveChannelEventTitle({
      productId: 'platform',
      titleKey: 'notification.event.platform.notification.self-test.title'
    }, 'zh-CN')).toBe('通知链路自检')
  })

  it('resolves product event titles from generated product notification copy', () => {
    expect(resolveChannelEventTitle({
      productId: 'market-intelligence',
      titleKey: 'notification.event.market-intelligence.briefing.ready.title'
    }, 'zh-CN')).toBe('日报已完成')
  })

  it('strips runtime placeholders so a title template never prints braces on screen', () => {
    expect(resolveChannelEventTitle({
      productId: 'market-intelligence',
      titleKey: 'notification.event.market-intelligence.post-generation.result.title'
    }, 'zh-CN')).toBe('帖子生成结果')
    // 去完占位符不剩字就返回 null，由调用方用兜底行名（不印 `{asset} {headline}`）。
    expect(resolveChannelEventTitle({
      productId: 'market-intelligence',
      titleKey: 'notification.event.market-intelligence.signal.triggered.title'
    }, 'zh-CN')).toBeNull()
  })

  it('never prints the key itself when nothing resolves', () => {
    expect(resolveChannelEventTitle({ productId: 'platform', titleKey: 'missing.key' }, 'zh-CN')).toBeNull()
  })
})
