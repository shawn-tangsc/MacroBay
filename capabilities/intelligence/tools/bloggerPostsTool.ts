import type { CapabilityToolDeclaration } from '@platform/capability-registry/types'

import { BLOGGER_FEED_MATERIAL_MAX_LIMIT, type BloggerFeedQuery, type BloggerFeedView } from '../contracts/bloggerPosts'

const bloggerPostsInputSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    asOf: { type: 'string', format: 'date-time' },
    window: { type: 'string', enum: ['24h', '7d'] },
    limit: { type: 'integer', minimum: 1, maximum: BLOGGER_FEED_MATERIAL_MAX_LIMIT },
    handle: { type: 'string' },
    itemId: { type: 'string' },
    cursor: { type: 'string' }
  }
} as const

const bloggerPostsOutputSchema = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['available', 'empty', 'unavailable'] },
    asOf: { type: 'string' },
    generatedAt: { type: 'string' },
    items: { type: 'array', items: { type: 'object' } },
    nextCursor: { type: 'string' },
    cause: { type: 'string', enum: ['no-posts', 'no-whitelist', 'source-disabled'] },
    reason: { type: 'string' }
  }
} as const

export const bloggerPostsTool: CapabilityToolDeclaration = Object.freeze({
  description:
    '读取白名单博主在 X 上的观点/争议帖子（观点素材，非事实读数；引用时必须署名 @handle 并附原帖链接）。'
    + '只读，不评分、不判读、不触发分析、不推送、不进日报/热点/新闻素材；返回字段 id/handle/displayName?/postedAt/url/text/textState/truncated?/media?（media 每项 kind photo|video|gif、previewUrl、width?、height?、altText?；video/gif 仅封面，不内嵌播放）。'
    + '可按 window（24h|7d，默认 7d）、limit（不传时返回 7 天窗内全量，最多 200 条；页面仍只展示 30 条）、handle、itemId 过滤；返回 nextCursor 时把它作为 cursor 再取下一页（同 7 天窗全量翻页、不重复不遗漏）；textState=unreadable 表示原帖文本读不到，不是没有文字。'
    + 'empty 的 cause 分 no-posts / no-whitelist / source-disabled；unavailable 是读失败。',
  title: { 'zh-CN': '博主帖观点素材', 'en-US': 'Blogger post commentary' },
  inputSchema: bloggerPostsInputSchema,
  outputSchema: bloggerPostsOutputSchema,
  schemaVersion: 1,
  readOnly: true,
  requiresTemporalBoundary: false,
  requiresApproval: 'never',
  timeoutMs: 10_000,
  maxOutputBytes: 64 * 1024,
  handlerKey: 'get-blogger-posts'
})

export type BloggerPostsToolReader = (query: BloggerFeedQuery) => Promise<BloggerFeedView>

let boundReader: BloggerPostsToolReader | undefined

export function setBloggerPostsToolReader(reader: BloggerPostsToolReader | undefined): void {
  boundReader = reader
}

export async function handleGetBloggerPosts(input: unknown): Promise<unknown> {
  const raw = (input ?? {}) as BloggerFeedQuery
  const query: BloggerFeedQuery = raw.limit === undefined
    ? { ...raw, limit: BLOGGER_FEED_MATERIAL_MAX_LIMIT }
    : raw
  if (boundReader === undefined) {
    const now = new Date().toISOString()
    return { state: 'unavailable', asOf: now, generatedAt: now, reason: 'blogger-feed-reader-unwired' }
  }
  return boundReader(query)
}
