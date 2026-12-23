import type { BloggerFeedView, BloggerPostView } from '../../contracts/bloggerPosts'
import { NEWS_SENTIMENT_LIMITS } from '../../schema/newsSentiment'

/** 博主帖正文上限（读口按同一个 NEWS_SENTIMENT_LIMITS.bodyChars 截断并标 truncated）。 */
export const BAZAAR_BLOGGER_TEXT_LIMIT = NEWS_SENTIMENT_LIMITS.bodyChars

export type BazaarBloggerPost = BloggerPostView

export type BazaarBloggerFeedState = 'loading' | 'available' | 'empty' | 'hidden' | 'unavailable'

export type BazaarBloggerFeed = Readonly<{
  state: BazaarBloggerFeedState
  items: readonly BazaarBloggerPost[]
  reason: string | null
}>

/** 读口三态 → 本屏块状态：no-posts 才是读者空态；no-whitelist（交付未配置）/ source-disabled（通道关闭）整块不显示。 */
export function mapBloggerFeed(view: BloggerFeedView): BazaarBloggerFeed {
  if (view.state === 'available') {
    if (view.items.length === 0) return { state: 'empty', items: [], reason: null }
    return { state: 'available', items: view.items, reason: null }
  }
  if (view.state === 'unavailable') {
    return { state: 'unavailable', items: [], reason: view.reason ?? null }
  }
  return { state: view.cause === 'no-posts' ? 'empty' : 'hidden', items: [], reason: null }
}

/** 原帖链接只接受 http(s)，其他目标不渲染链接。 */
export function isHttpBloggerUrl(url: string): boolean {
  return /^https?:\/\//iu.test(url.trim())
}
