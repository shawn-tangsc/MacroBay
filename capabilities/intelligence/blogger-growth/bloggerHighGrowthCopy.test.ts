import { describe, expect, it } from 'vitest'

import { createNotificationCopyPort } from '@platform/notifications/contracts/notificationCopyPort'
import type { NotificationRecord } from '@platform/notifications/contracts/notificationContracts'
import { formatPushText } from '@platform/notifications/delivery/channelPushPort'
import { notificationCopy } from '@platform/i18n/notificationCopy'
import { createNotificationDelivery } from '@platform/notifications/runtime/notificationRuntimeDelivery'

import {
  bloggerHighGrowthActions,
  bloggerHighGrowthExcerptsOf,
  bloggerHighGrowthIdentityOf,
  bloggerHighGrowthRendered,
  bloggerHighGrowthRoleOf,
  bloggerPostFirstParagraphOf,
  bloggerPostExcerptOf
} from './bloggerHighGrowthCopy'

describe('博主帖高增速手机成句：reason 标 internal，不进手机正文', () => {
  it('zh/en 两格都声明 reasonKind internal；平台投递按声明跳过 reason，中心/留档保留理由句', async () => {
    const rendered = bloggerHighGrowthRendered({ role: '链上数据分析博主', name: '余烬' }, 6_000)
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
    expect(pushText).toBe('🐵 申猴 · 博主帖浏览增速提醒\n\n链上数据分析博主 余烬的帖子浏览增速约 6,000 次/小时')
    expect(pushText).not.toContain('推送门槛')
    expect(pushText).not.toContain('@EmberCN')
  })

  it('摘要：按空行取第一段非空文字、段内折叠空白、空/全空白省略、不拼 URL', () => {
    expect(bloggerPostExcerptOf(undefined)).toBeUndefined()
    expect(bloggerPostExcerptOf('   \n\t  ')).toBeUndefined()
    // 多段只取首段；无空行则整帖作为一段（段内单换行/连续空白折叠）
    expect(bloggerPostFirstParagraphOf('a  b\n\nc')).toBe('a b')
    expect(bloggerPostExcerptOf('a  b\n\nc')).toBe('a b')
    expect(bloggerPostFirstParagraphOf('a\tb\nc\n\nd')).toBe('a b c')
    // 首段为空/纯空白时跳到下一非空段
    expect(bloggerPostFirstParagraphOf('  \n\n\t\n\n第一段\u3000内容\n\n第二段')).toBe('第一段 内容')
    expect(bloggerPostExcerptOf('圣诞盲盒上线：买 $100 开盲盒，中奖率 50%，最高 80 USDC。\n\n参与方式见评论'))
      .toBe('圣诞盲盒上线：买 $100 开盲盒，中奖率 50%，最高 80 USDC。')
    expect(bloggerPostExcerptOf('see https://x.com/a/status/1')).toBe('see https://x.com/a/status/1')
  })

  it('摘要上限按语言：zh 60 / en 120 Unicode 码点（含省略号）、emoji 不拆；we-media 默认 80', () => {
    const exactZh = '中'.repeat(60)
    expect(bloggerPostExcerptOf(exactZh, 60)).toBe(exactZh)
    expect(Array.from(bloggerHighGrowthExcerptsOf(exactZh)!['zh-CN'])).toHaveLength(60)
    expect(Array.from(bloggerHighGrowthExcerptsOf(exactZh)!['en-US'])).toHaveLength(60)
    const longZh = '字'.repeat(70)
    const excerpts = bloggerHighGrowthExcerptsOf(longZh)!
    expect(Array.from(excerpts['zh-CN'])).toHaveLength(60)
    expect(excerpts['zh-CN'].endsWith('…')).toBe(true)
    expect(excerpts['en-US']).toBe(longZh)

    const exactEn = 'x'.repeat(120)
    expect(Array.from(bloggerHighGrowthExcerptsOf(exactEn)!['en-US'])).toHaveLength(120)
    const longEn = 'y'.repeat(140)
    const cutEn = bloggerHighGrowthExcerptsOf(longEn)!['en-US']
    expect(Array.from(cutEn)).toHaveLength(120)
    expect(cutEn.endsWith('…')).toBe(true)
    expect(Array.from(cutEn).slice(0, -1).every((char) => char === 'y')).toBe(true)
    expect(bloggerHighGrowthExcerptsOf(longEn)!['zh-CN']).toBe(`${'y'.repeat(59)}…`)

    // emoji 按 code point 计，不拆代理对
    const emoji = '😀'.repeat(100)
    const cutEmojiZh = bloggerHighGrowthExcerptsOf(emoji)!['zh-CN']
    expect(Array.from(cutEmojiZh)).toHaveLength(60)
    expect(cutEmojiZh.endsWith('…')).toBe(true)
    const cutEmojiEn = bloggerHighGrowthExcerptsOf(emoji)!['en-US']
    expect(Array.from(cutEmojiEn)).toHaveLength(100)

    // we-media 读口同一取法、上限 80
    const exact80 = 'z'.repeat(80)
    expect(Array.from(bloggerPostExcerptOf(exact80)!)).toHaveLength(80)
    const cut80 = bloggerPostExcerptOf('w'.repeat(100))!
    expect(Array.from(cut80)).toHaveLength(80)
    expect(cut80.endsWith('…')).toBe(true)
    expect(bloggerPostExcerptOf('第一段\u3000内容\n\n第二段')).toBe('第一段 内容')
  })

  it('身份句：角色取 description 首短句；名字优先 label，其次 displayName；只有 handle 时视为无名', () => {
    expect(bloggerHighGrowthRoleOf('币安创始人')).toBe('币安创始人')
    expect(bloggerHighGrowthRoleOf('美国总统；关税、贸易和加密政策表态影响美股和比特币')).toBe('美国总统')
    expect(bloggerHighGrowthRoleOf('Castle Island Ventures 合伙人、比特币评论者')).toBe('Castle Island Ventures 合伙人、比特币评论者')
    expect(bloggerHighGrowthRoleOf('a, b')).toBe('a')
    expect(bloggerHighGrowthRoleOf('  ')).toBeUndefined()
    expect(bloggerHighGrowthRoleOf(undefined)).toBeUndefined()

    expect(bloggerHighGrowthIdentityOf({
      handle: 'cz_binance',
      whitelist: { label: 'CZ', description: '币安创始人' }
    })).toEqual({ role: '币安创始人', name: 'CZ' })
    // label 与 handle 相同 → 用 raw.displayName；role 仍取 description
    expect(bloggerHighGrowthIdentityOf({
      handle: 'EmberCN',
      whitelist: { label: 'EmberCN', description: '链上数据分析博主' },
      displayName: '余烬'
    })).toEqual({ role: '链上数据分析博主', name: '余烬' })
    // 无 description、有 label → 只有名字
    expect(bloggerHighGrowthIdentityOf({
      handle: 'saylor',
      whitelist: { label: 'Michael Saylor' }
    })).toEqual({ name: 'Michael Saylor' })
    // 只有 handle / 与 handle 相同的显示名 → 无名，无角色
    expect(bloggerHighGrowthIdentityOf({
      handle: 'saylor',
      whitelist: { label: 'saylor' },
      displayName: '@saylor'
    })).toEqual({})
    expect(bloggerHighGrowthIdentityOf({ handle: 'saylor' })).toEqual({})
    // 白名单缺失 → 仍可用 raw.displayName
    expect(bloggerHighGrowthIdentityOf({ handle: 'EmberCN', displayName: '余烬' })).toEqual({ name: '余烬' })
  })

  it('成品句：两语各用自己的摘要（增速句+空行+摘要）；无摘要只增速句；未知/空摘要不追加', () => {
    const identity = { role: '链上数据分析博主', name: '余烬' }
    const withExcerpt = bloggerHighGrowthRendered(identity, 3_000, {
      'zh-CN': '交易所被盗，主流资产承压',
      'en-US': 'Exchange hacked, major assets under pressure'
    })
    expect(withExcerpt['zh-CN']).toMatchObject({
      body: '链上数据分析博主 余烬的帖子浏览增速约 3,000 次/小时\n\n交易所被盗，主流资产承压',
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      reasonKind: 'internal'
    })
    expect(withExcerpt['en-US']).toMatchObject({
      body: "链上数据分析博主 余烬's post is gaining about 3,000 views per hour\n\nExchange hacked, major assets under pressure",
      title: '🐵 Monkey · Blogger post view-growth alert',
      reasonKind: 'internal'
    })
    for (const excerpts of [undefined, {}, { 'zh-CN': '', 'en-US': '' }]) {
      const rendered = bloggerHighGrowthRendered(identity, 3_000, excerpts)
      expect(rendered['zh-CN']?.body).toBe('链上数据分析博主 余烬的帖子浏览增速约 3,000 次/小时')
      expect(rendered['en-US']?.body).toBe("链上数据分析博主 余烬's post is gaining about 3,000 views per hour")
    }
    const longText = '长'.repeat(70)
    const split = bloggerHighGrowthRendered(identity, 3_000, bloggerHighGrowthExcerptsOf(longText))
    expect(split['zh-CN']?.body).toBe(`链上数据分析博主 余烬的帖子浏览增速约 3,000 次/小时\n\n${'长'.repeat(59)}…`)
    expect(split['en-US']?.body).toBe(`链上数据分析博主 余烬's post is gaining about 3,000 views per hour\n\n${longText}`)
  })

  it('身份句组合：角色+名字、仅角色、仅名字、都没有用泛称；绝不出现 @handle', () => {
    expect(bloggerHighGrowthRendered({ role: '币安创始人', name: 'CZ' }, 2_678)['zh-CN']?.body)
      .toBe('币安创始人 CZ的帖子浏览增速约 2,678 次/小时')
    expect(bloggerHighGrowthRendered({ role: '币安创始人', name: 'CZ' }, 2_678)['en-US']?.body)
      .toBe("币安创始人 CZ's post is gaining about 2,678 views per hour")
    expect(bloggerHighGrowthRendered({ role: '链上数据分析博主' }, 2_678)['zh-CN']?.body)
      .toBe('链上数据分析博主的帖子浏览增速约 2,678 次/小时')
    expect(bloggerHighGrowthRendered({ name: 'Michael Saylor' }, 2_678)['zh-CN']?.body)
      .toBe('Michael Saylor的帖子浏览增速约 2,678 次/小时')
    expect(bloggerHighGrowthRendered({ name: 'Michael Saylor' }, 2_678)['en-US']?.body)
      .toBe("Michael Saylor's post is gaining about 2,678 views per hour")
    expect(bloggerHighGrowthRendered(undefined, 2_678)['zh-CN']?.body)
      .toBe('一位博主的帖子浏览增速约 2,678 次/小时')
    expect(bloggerHighGrowthRendered({}, 2_678)['en-US']?.body)
      .toBe("A blogger's post is gaining about 2,678 views per hour")
    for (const identity of [{ role: '币安创始人', name: 'CZ' }, { name: 'Michael Saylor' }, undefined]) {
      const rendered = bloggerHighGrowthRendered(identity, 2_678)
      expect(rendered['zh-CN']?.body).not.toContain('@')
      expect(rendered['en-US']?.body).not.toContain('@')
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
