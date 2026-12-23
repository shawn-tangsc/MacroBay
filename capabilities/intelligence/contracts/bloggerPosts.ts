/**
 * 博主帖（X 博主观点/争议素材）只读视图（r55 Phase 2-临时，/media 路径）。
 *
 * 不是新闻、不评分、不判读、不推送。数据来自 raw record（sourceId='x-bloggers'），
 * 不建新表；只读 IPC 与巳蛇只读工具共用同一份读函数。
 */
export type BloggerPostView = Readonly<{
  id: string
  /** X screen_name（不含 @；展示时加 @）。 */
  handle: string
  displayName?: string
  postedAt: string
  url: string
  /** 原帖文本；textState='unreadable' 时为空串，不是「没有文字」。 */
  text: string
  textState: 'available' | 'unreadable'
  truncated?: boolean
}>

export type BloggerFeedCause = 'no-posts' | 'no-whitelist' | 'source-disabled'

export type BloggerFeedView =
  | Readonly<{
    state: 'available'
    asOf: string
    generatedAt: string
    items: readonly BloggerPostView[]
  }>
  | Readonly<{
    state: 'empty'
    asOf: string
    generatedAt: string
    cause: BloggerFeedCause
  }>
  | Readonly<{
    state: 'unavailable'
    asOf: string
    generatedAt: string
    reason?: string
  }>

export type BloggerFeedQuery = Readonly<{
  asOf?: string
  /** 只读窗口；默认 7d（保留期 7 天，不提供全历史）。 */
  window?: '24h' | '7d'
  /** 页面/lead 判读默认 30 条（PRD 7 天/30 条）；只读函数硬上限见 BLOGGER_FEED_MATERIAL_MAX_LIMIT。 */
  limit?: number
  /** 按 @handle 过滤（可带或不带 @）。 */
  handle?: string
  /** 单条：按 status id（或 raw record id）取。 */
  itemId?: string
}>

export const BLOGGER_FEED_DEFAULT_LIMIT = 30
/** 页面（`getBloggerFeed`）展示上限：PRD 7 天/30 条。 */
export const BLOGGER_FEED_MAX_LIMIT = 30
/** 只读函数与 material 工具（get_blogger_posts）的硬上限：7 天窗内全量可读，防单次输出过大。 */
export const BLOGGER_FEED_MATERIAL_MAX_LIMIT = 200
export const BLOGGER_FEED_DEFAULT_WINDOW: '7d' = '7d'
export const BLOGGER_FEED_WINDOW_MS = Object.freeze({
  '24h': 24 * 60 * 60 * 1_000,
  '7d': 7 * 24 * 60 * 60 * 1_000
})
