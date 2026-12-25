import { describe, expect, it } from 'vitest'

import { createNotificationCopyPort } from '@platform/notifications/contracts/notificationCopyPort'
import type { NotificationRecord } from '@platform/notifications/contracts/notificationContracts'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { createNotificationDelivery } from '@platform/notifications/runtime/notificationRuntimeDelivery'

import {
  bloggerHighGrowthActions,
  bloggerHighGrowthRendered,
  bloggerPostExcerptOf
} from './bloggerHighGrowthCopy'

describe('博主帖高增速手机成句：reason 标 internal，不进手机正文', () => {
  it('zh/en 两格都声明 reasonKind internal；平台投递按声明跳过 reason，中心/留档保留理由句', async () => {
    const rendered = bloggerHighGrowthRendered('EmberCN', 6_000)
    expect(rendered['zh-CN']?.reasonKind).toBe('internal')
    expect(rendered['en-US']?.reasonKind).toBe('internal')
    const record = {
      id: 'record-high-growth-1',
      owner: 'market-intelligence',
      sourceId: 'market-intelligence.x-bloggers',
      eventTypeId: 'market-intelligence.x-bloggers.high-growth',
      productId: 'market-intelligence',
      delivery: {},
      severity: 'info',
      priority: 'normal',
      channels: ['center', 'channel'],
      state: 'unread',
      actions: [],
      occurrenceCount: 1,
      rendered,
      createdAt: '2026-12-25T06:30:00.000Z',
      updatedAt: '2026-12-25T06:30:00.000Z'
    } as unknown as NotificationRecord
    const delivery = createNotificationDelivery({
      clock: { now: () => new Date('2026-12-25T06:30:00.000Z'), timeZone: () => 'UTC' },
      now: () => '2026-12-25T06:30:00.000Z',
      diagnostics: () => undefined,
      copy: createNotificationCopyPort({ platform: notificationCopy, products: undefined })
    })
    const content = await delivery.resolveContent(record, 'zh-CN')
    expect(content.reasonInternal).toBe(true)
    expect(content.reason).toBe('有一条博主帖的浏览增速达到了推送门槛。')
    const pushText = formatPushText(content)
    expect(pushText).toBe('🐵 申猴 · 博主帖浏览增速提醒\n\n@EmberCN 的帖子浏览增速约 6,000 次/小时')
    expect(pushText).not.toContain('推送门槛')
  })

  it('摘要：折叠空白、按 code point 截断含省略号、空/全空白省略、不拼 URL', () => {
    expect(bloggerPostExcerptOf(undefined)).toBeUndefined()
    expect(bloggerPostExcerptOf('   \n\t  ')).toBeUndefined()
    expect(bloggerPostExcerptOf('a  b\n\nc')).toBe('a b c')
    const exact = 'x'.repeat(80)
    expect(Array.from(bloggerPostExcerptOf(exact)!).length).toBe(80)
    const long = 'y'.repeat(120)
    const cut = bloggerPostExcerptOf(long)!
    expect(Array.from(cut).length).toBe(80)
    expect(cut.endsWith('…')).toBe(true)
    expect(Array.from(cut).slice(0, -1).every((char) => char === 'y')).toBe(true)
    // emoji 按 code point 计，不拆代理对
    const emoji = '😀'.repeat(100)
    const cutEmoji = bloggerPostExcerptOf(emoji)!
    expect(Array.from(cutEmoji).length).toBe(80)
    expect(cutEmoji.endsWith('…')).toBe(true)
    expect(bloggerPostExcerptOf('see https://x.com/a/status/1')).toBe('see https://x.com/a/status/1')
  })

  it('成品句：有摘要 body=增速句+空行+摘要、无摘要只增速句；未知/空摘要不追加', () => {
    const withExcerpt = bloggerHighGrowthRendered('EmberCN', 3_000, '交易所被盗，主流资产承压')
    expect(withExcerpt['zh-CN']).toMatchObject({
      body: '@EmberCN 的帖子浏览增速约 3,000 次/小时\n\n交易所被盗，主流资产承压',
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      reasonKind: 'internal'
    })
    expect(withExcerpt['en-US']).toMatchObject({
      body: "@EmberCN's post is gaining about 3,000 views per hour\n\n交易所被盗，主流资产承压",
      title: '🐵 Monkey · Blogger post view-growth alert',
      reasonKind: 'internal'
    })
    for (const excerpt of [undefined, '']) {
      expect(bloggerHighGrowthRendered('EmberCN', 3_000, excerpt)['zh-CN']?.body).toBe('@EmberCN 的帖子浏览增速约 3,000 次/小时')
    }
  })

  it('看原帖动作：仅合法 https、带主机名；其余原样空动作；labelRef 用产品动作键', () => {
    expect(bloggerHighGrowthActions('https://x.com/EmberCN/status/100')).toEqual([{
      id: 'open-blogger-post',
      kind: 'open-external',
      url: 'https://x.com/EmberCN/status/100',
      labelRef: {
        scope: 'product',
        productId: 'market-intelligence',
        key: 'notification.action.market-intelligence.open-blogger-post'
      }
    }])
    for (const url of ['http://x.com/a/1', 'javascript:alert(1)', 'file:///etc/passwd', '/relative/1', '', 'https://', undefined]) {
      expect(bloggerHighGrowthActions(url), String(url)).toEqual([])
    }
  })
})
