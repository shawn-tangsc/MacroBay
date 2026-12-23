import type { BloggerFeedQuery, BloggerFeedView } from './bloggerPosts'

/**
 * 申猴 → 巳蛇 候选来源读口（§9.6，2026-12-24）：热点 worthy + 白名单博主帖全量。
 *
 * 只读 intelligence 自己的热点榜与博主帖读口（`squareHotTopicsStore` / `readBloggerFeed`）；
 * 不走交接单 / `lead` / 读者推送稿（E5）。we-media 经 `ports.readPorts.get('intelligence')`
 * 晚取同一个对象，不在自己那边读 intelligence 的库表。
 */

/** 申猴已判值得发帖、且解读已完成的一条热点话题（给发帖线做候选素材）。 */
export type WorthyTopicItem = Readonly<{
  slug: string
  topicTag: string
  topicUrl: string
  rank: number
  discussingCount?: number
  importance?: number
  eventKind?: string
  interpretation?: string
  postReason?: string
  interpretedAt?: string
}>

export type WorthyTopicsResult =
  | Readonly<{
    state: 'available'
    capturedAt: string
    /** 旧榜仍返回 items，但 `stale=true`：读方据此跳过，不拿旧榜当新榜。 */
    stale: boolean
    items: readonly WorthyTopicItem[]
  }>
  | Readonly<{ state: 'empty'; cause: 'not-captured' | 'no-worthy' }>
  | Readonly<{ state: 'unavailable'; reason: string }>

export type PostCandidateSourceReadPort = Readonly<{
  readWorthyTopics: () => Promise<WorthyTopicsResult>
  readBloggerPosts: (query?: BloggerFeedQuery) => Promise<BloggerFeedView>
}>
