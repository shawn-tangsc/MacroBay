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
 * 取原帖第一段非空文字（§13.2，确定性、无内容判断）：按空行（连续两个及以上换行）分段，
 * 跳过空段/纯空白段，取第一段；段内连续空白折叠成一个半角空格并去首尾。
 * 空/全空白返回 undefined（不写空行/占位/「未知」），不追加 URL 或标签。
 */
export function bloggerPostFirstParagraphOf(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  for (const paragraph of text.split(/\r?\n(?:[^\S\r\n]*\r?\n)+/u)) {
    const folded = paragraph.replace(/\s+/gu, ' ').trim()
    if (folded !== '') return folded
  }
  return undefined
}

function truncateExcerpt(paragraph: string, maxChars: number): string {
  const chars = Array.from(paragraph)
  if (chars.length <= maxChars) return paragraph
  return `${chars.slice(0, Math.max(0, maxChars - 1)).join('')}…`
}

/**
 * 帖子正文摘要（§13.2）：先取第一段非空文字（段内折叠空白），再按 Unicode 码点截断到上限。
 * 手机通知按语言各取上限（zh 60 / en 120）；we-media 读口默认 80。
 */
export function bloggerPostExcerptOf(text: string | undefined, maxChars: number = bloggerGrowthThresholds.weMediaExcerptMaxChars): string | undefined {
  const paragraph = bloggerPostFirstParagraphOf(text)
  if (paragraph === undefined) return undefined
  return truncateExcerpt(paragraph, maxChars)
}

/** 手机通知的两语摘要：同一段原帖正文，不翻译，按通知语言各自上限截断。 */
export function bloggerHighGrowthExcerptsOf(
  text: string | undefined
): Readonly<{ 'zh-CN': string; 'en-US': string }> | undefined {
  const paragraph = bloggerPostFirstParagraphOf(text)
  if (paragraph === undefined) return undefined
  return {
    'zh-CN': truncateExcerpt(paragraph, bloggerGrowthThresholds.excerptMaxCharsByLanguage['zh-CN']),
    'en-US': truncateExcerpt(paragraph, bloggerGrowthThresholds.excerptMaxCharsByLanguage['en-US'])
  }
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

export type BloggerHighGrowthExcerpts = Readonly<{ 'zh-CN'?: string; 'en-US'?: string }>

/** 高增速手机通知的博主身份：role 为白名单 description 的首个短句，name 为显示名（绝不放 handle）。 */
export type BloggerHighGrowthIdentity = Readonly<{ role?: string; name?: string }>

/** description 的第一个短句（按 `；` `;` `，` `,` 取第一段）；空/缺返回 undefined。设置页仍显示完整描述。 */
export function bloggerHighGrowthRoleOf(description: string | undefined): string | undefined {
  if (description === undefined) return undefined
  const trimmed = description.trim()
  if (trimmed === '') return undefined
  const first = trimmed.split(/[；;，,]/u)[0]?.trim() ?? ''
  return first === '' ? undefined : first
}

function nameWithoutHandle(value: string | undefined, handle: string): string | undefined {
  if (value === undefined) return undefined
  const trimmed = value.trim().replace(/^@+/u, '').trim()
  if (trimmed === '') return undefined
  if (trimmed.toLowerCase() === handle.trim().replace(/^@+/u, '').toLowerCase()) return undefined
  return trimmed
}

/**
 * 身份取值（用户 2026-12-27）：role 取当前白名单 description 首短句；name 优先白名单 label，
 * 其次 raw.displayName；两者与 handle 相同或为空时视为无名（绝不把 handle 当名字）。
 */
export function bloggerHighGrowthIdentityOf(input: Readonly<{
  handle: string
  whitelist?: Readonly<{ label?: string; description?: string }>
  displayName?: string
}>): BloggerHighGrowthIdentity {
  const role = bloggerHighGrowthRoleOf(input.whitelist?.description)
  const name = nameWithoutHandle(input.whitelist?.label, input.handle)
    ?? nameWithoutHandle(input.displayName, input.handle)
  return Object.freeze({
    ...(role === undefined ? {} : { role }),
    ...(name === undefined ? {} : { name })
  })
}

function highGrowthLeadZh(identity: BloggerHighGrowthIdentity | undefined, formatted: string): string {
  const role = identity?.role?.trim() ?? ''
  const name = identity?.name?.trim() ?? ''
  const subject = role !== '' && name !== '' ? `${role} ${name}` : role !== '' ? role : name !== '' ? name : '一位博主'
  return `${subject}的帖子浏览增速约 ${formatted} 次/小时`
}

function highGrowthLeadEn(identity: BloggerHighGrowthIdentity | undefined, formatted: string): string {
  const role = identity?.role?.trim() ?? ''
  const name = identity?.name?.trim() ?? ''
  if (role === '' && name === '') return `A blogger's post is gaining about ${formatted} views per hour`
  const subject = role !== '' && name !== '' ? `${role} ${name}` : role !== '' ? role : name
  return `${subject}'s post is gaining about ${formatted} views per hour`
}

/**
 * 手机高增速通知的成品句（产品 4566dc1fb / 3fb2180 终审三格；2026-12-27 用户纠正：
 * 正文只写身份与显示名，不出现 @handle）。两语各自带自己的摘要（zh 60 / en 120）；空/缺省略，不追加空行。
 */
export function bloggerHighGrowthRendered(
  identity: BloggerHighGrowthIdentity | undefined,
  speedPerHour: number,
  excerpts?: BloggerHighGrowthExcerpts
): NotificationContentByLanguage {
  const zhN = formatCount(speedPerHour, 'zh-CN')
  const enN = formatCount(speedPerHour, 'en-US')
  const zhExcerpt = excerpts?.['zh-CN']
  const enExcerpt = excerpts?.['en-US']
  const zhSuffix = zhExcerpt === undefined || zhExcerpt === '' ? '' : `\n\n${zhExcerpt}`
  const enSuffix = enExcerpt === undefined || enExcerpt === '' ? '' : `\n\n${enExcerpt}`
  return {
    'zh-CN': {
      title: '🐵 申猴 · 博主帖浏览增速提醒',
      body: `${highGrowthLeadZh(identity, zhN)}${zhSuffix}`,
      reason: '有一条博主帖的浏览增速达到了推送门槛。',
      reasonKind: 'internal'
    },
    'en-US': {
      title: '🐵 Monkey · Blogger post view-growth alert',
      body: `${highGrowthLeadEn(identity, enN)}${enSuffix}`,
      reason: "A blogger post's view growth reached the alert threshold.",
      reasonKind: 'internal'
    }
  }
}
