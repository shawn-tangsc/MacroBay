import { describe, expect, it } from 'vitest'

import { createNotificationCopyPort } from '@platform/notifications/contracts/notificationCopyPort'
import type { NotificationRecord } from '@platform/notifications/contracts/notificationContracts'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { createNotificationDelivery } from '@platform/notifications/runtime/notificationRuntimeDelivery'

import { bloggerHighGrowthRendered } from './bloggerHighGrowthCopy'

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
})
