import type { NotificationContentByLanguage } from '@platform/notifications/contracts/notificationContracts'

function formatCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value)
  } catch {
    return String(value)
  }
}

/** 手机高增速通知的成品句（产品 4566dc1fb / 3fb2180 终审三格；{handle} 不带 @）。 */
export function bloggerHighGrowthRendered(handle: string, speedPerHour: number): NotificationContentByLanguage {
  const zhN = formatCount(speedPerHour, 'zh-CN')
  const enN = formatCount(speedPerHour, 'en-US')
  return {
    'zh-CN': {
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      body: `@${handle} 的帖子浏览增速约 ${zhN} 次/小时`,
      reason: '有一条博主帖的浏览增速达到了推送门槛。',
      reasonKind: 'internal'
    },
    'en-US': {
      title: '🐵 Monkey · Blogger post view-growth alert',
      body: `@${handle}'s post is gaining about ${enN} views per hour`,
      reason: "A blogger post's view growth reached the alert threshold.",
      reasonKind: 'internal'
    }
  }
}
