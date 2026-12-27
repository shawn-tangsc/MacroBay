/**
 * 博主帖（X 博主观点/争议素材）只读视图（r55 Phase 2-临时，/media 路径）。
 *
 * 不是新闻、不评分、不判读、不推送。数据来自 raw record（sourceId='x-bloggers'），
 * 不建新表；只读 IPC 与巳蛇只读工具共用同一份读函数。
 */
import type { BloggerMediaView } from './bloggerMediaView'
export type { BloggerMediaView } from './bloggerMediaView'
import type { BloggerPostMetricsView } from './bloggerMetrics'

/**
 * 博主帖互动计数（X 接口每次返回的累计值）。缺/非法字段缺席，不补 0；0 是真实 0。
 * 只读展示/下游判断用，不参与价值门槛、lead、handoff、摘要或候选筛选。
 */
export type BloggerPostMetrics = Readonly<{
  views?: number
  replies?: number
  reposts?: number
  likes?: number
  bookmarks?: number
  quotes?: number
}>

export type BloggerPostView = Readonly<{
  id: string
  /** X screen_name（不含 @；展示时加 @）。 */
  handle: string
  displayName?: string
  /** 当前白名单该账号的只读身份备注（X 博主白名单 description；缺/空则省略）。 */
  description?: string
  /** 当前白名单该账号的显示名（X 博主白名单 label；缺/空则省略）。 */
  label?: string
  postedAt: string
  url: string
  /** 原帖文本；textState='unreadable' 时为空串，不是「没有文字」。 */
  text: string
  textState: 'available' | 'unreadable'
  truncated?: boolean
  /** 规范化媒体清单（最多 4 条；缺/全坏时省略，不出现空数组）。旧 v1 payload 无此字段。 */
  media?: readonly BloggerMediaView[]
  /** 采集时的互动计数（读口取自 metrics 库 latest；没有观测时整个字段缺席）。 */
  metrics?: BloggerPostMetricsView
}>

export type BloggerFeedCause = 'no-posts' | 'no-whitelist' | 'source-disabled'

export type BloggerFeedView =
  | Readonly<{
    state: 'available'
    asOf: string
    generatedAt: string
    items: readonly BloggerPostView[]
    /** 计数库未接/读失败为 unavailable（items 不带 metrics，其余照常）；读通为 available。 */
    metricsState?: 'available' | 'unavailable'
    /** 游标分页：还有下一页时给（按 postedAt desc, id desc）；仅 available 时出现。 */
    nextCursor?: string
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
  /** 游标：上一页最后一条的 `(postedAt, id)`；按 postedAt desc, id desc 取下一页。 */
  cursor?: string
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
