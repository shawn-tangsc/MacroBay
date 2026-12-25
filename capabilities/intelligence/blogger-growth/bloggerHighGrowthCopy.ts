import type {
  NotificationAction,
  NotificationContentByLanguage
} from '@platform/notifications/contracts/notificationContracts'

import { bloggerGrowthThresholds } from '../contracts/bloggerMetrics'
import {
  INTELLIGENCE_PRODUCT_ID,
  OPEN_BLOGGER_POST_ACTION_KEY
} from '../contracts/intelligenceIdentity'

function formatCount(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale).format(value)
  } catch {
    return String(value)
  }
}

/**
 * 帖子正文摘要（§13.2，确定性、无内容判断）：折叠空白 → 按 Unicode code point 截断到上限；
 * 空/全空白返回 undefined（不写空行/占位/「未知」），不追加 URL 或标签。
 */
export function bloggerPostExcerptOf(text: string | undefined, maxChars: number = bloggerGrowthThresholds.excerptMaxChars): string | undefined {
  if (text === undefined) return undefined
  const folded = text.replace(/\s+/gu, ' ').trim()
  if (folded === '') return undefined
  const chars = Array.from(folded)
  if (chars.length <= maxChars) return folded
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join('')}…`
}

/** 合法的绝对 https 原帖链接（带主机名）才产「看原帖」动作；其余一律空动作数组。 */
export function bloggerHighGrowthActions(url: string | undefined): readonly NotificationAction[] {
  if (url === undefined || url.trim() === '') return []
  try {
    const parsed = new URL(url.trim())
    if (parsed.protocol !== 'https:' || parsed.hostname === '') return []
    return [{
      id: 'open-blogger-post',
      kind: 'open-external',
      url: parsed.toString(),
      labelRef: {
        scope: 'product',
        productId: INTELLIGENCE_PRODUCT_ID,
        key: OPEN_BLOGGER_POST_ACTION_KEY
      }
    }]
  } catch {
    return []
  }
}

/** 手机高增速通知的成品句（产品 4566dc1fb / 3fb2180 终审三格；{handle} 不带 @；body 可带摘要）。 */
export function bloggerHighGrowthRendered(handle: string, speedPerHour: number, excerpt?: string): NotificationContentByLanguage {
  const zhN = formatCount(speedPerHour, 'zh-CN')
  const enN = formatCount(speedPerHour, 'en-US')
  const suffix = excerpt === undefined || excerpt === '' ? '' : `\n\n${excerpt}`
  return {
    'zh-CN': {
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      body: `@${handle} 的帖子浏览增速约 ${zhN} 次/小时${suffix}`,
      reason: '有一条博主帖的浏览增速达到了推送门槛。',
      reasonKind: 'internal'
    },
    'en-US': {
      title: '🐵 Monkey · Blogger post view-growth alert',
      body: `@${handle}'s post is gaining about ${enN} views per hour${suffix}`,
      reason: "A blogger post's view growth reached the alert threshold.",
      reasonKind: 'internal'
    }
  }
}
