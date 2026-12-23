import { hashPayload } from '@platform/jobs'

import type {
  AppendRawRecordInput,
  IntelligenceSourceConfig,
  NormalizedIntelligenceItemDraft,
  ParsedIntelligenceRecord
} from '@capabilities/data-sources'

import {
  isWithinMaxAge,
  publishedAtOf,
  readApiPayload,
  readId,
  trimString,
  xArticleStatusPermalink
} from '../x-articles/xArticlesText'

/**
 * `x-bloggers`（博主帖/观点素材）的 `/media` 临时采集解析（Phase 2-临时）。
 *
 * 只覆盖带图/视频且有文字的帖子；纯文字帖要等 `/statuses` 恢复后补。只收原帖：
 * 跳过 `reposted_by`（纯转推）与 `replying_to`（纯回复）；不递归抓引用/thread。
 * 博主帖不评分、不进 news_sentiment，只写 raw record（7 天保留）供只读读口使用。
 */
export const X_BLOGGERS_PARSER_VERSION = 'x-bloggers-v1'
export const X_BLOGGERS_DEFAULT_MAX_AGE_DAYS = 7
export const X_BLOGGERS_MAX_ACCOUNTS_PER_POLL = 20
export const X_BLOGGERS_MAX_POSTS_PER_POLL = 30
export const X_BLOGGERS_MAX_REQUESTS_PER_ROUND = 20

export type XBloggerPost = Readonly<{
  id: string
  handle: string
  displayName?: string
  postedAt: string
  postedAtRaw?: string
  url: string
  text: string
  lang?: string
  mediaCount: number
}>

export type XBloggerRawPayload = Readonly<{
  kind: 'x-blogger-post'
  id: string
  handle: string
  displayName?: string
  postedAt: string
  postedAtRaw?: string
  url: string
  text: string
  lang?: string
  mediaCount: number
}>

export function xBloggerDedupeKey(statusId: string): string {
  return `x:post:${statusId}`
}

export function buildXBloggersMediaUrl(account: { restId: string }, apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/profile/id:${account.restId}/media`
}

function mediaCountOf(media: unknown): number {
  if (!media || typeof media !== 'object' || Array.isArray(media)) return 0
  const record = media as Record<string, unknown>
  if (Array.isArray(record.all)) return record.all.length
  let count = 0
  for (const key of ['photos', 'videos', 'gifs']) {
    if (Array.isArray(record[key])) count += (record[key] as unknown[]).length
  }
  return count
}

/**
 * 解析 `/2/profile/id:<restId>/media` 响应。`results` 里的每个 status 都是带媒体的帖子；
 * 过滤纯转推、纯回复、无文字帖（纯媒体）、超窗，按 status id 去重。
 * 全部行都坏掉才抛；合法但被过滤的行不算坏行。
 */
export function parseXBloggersMediaResponse(
  bodyText: string,
  now: Date,
  maxAgeDays: number = X_BLOGGERS_DEFAULT_MAX_AGE_DAYS
): XBloggerPost[] {
  const payload = readApiPayload(bodyText, 'X blogger media')
  const results = payload.results
  if (!Array.isArray(results)) throw new Error('X blogger media response carried no results array.')
  const posts = new Map<string, XBloggerPost>()
  let malformed = 0
  for (const row of results) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      malformed += 1
      continue
    }
    const record = row as Record<string, unknown>
    if (record.reposted_by !== null && record.reposted_by !== undefined) continue
    if (record.replying_to !== null && record.replying_to !== undefined) continue
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (text.length === 0) continue
    const mediaCount = mediaCountOf(record.media)
    if (mediaCount === 0) continue
    const id = readId(record.id)
    const author = record.author && typeof record.author === 'object'
      ? record.author as Record<string, unknown>
      : undefined
    const handle = trimString(author?.screen_name)
    const published = publishedAtOf(record.created_at ?? record.created_timestamp)
    if (!id || !handle || published === undefined) {
      malformed += 1
      continue
    }
    if (!isWithinMaxAge(published.publishedAt, now, maxAgeDays)) continue
    if (posts.has(id)) continue
    const displayName = trimString(author?.name)
    const lang = trimString(record.lang)
    posts.set(id, {
      id,
      handle,
      ...(displayName ? { displayName } : {}),
      postedAt: published.publishedAt,
      ...(published.publishedAtRaw ? { postedAtRaw: published.publishedAtRaw } : {}),
      url: xArticleStatusPermalink(handle, id),
      text,
      ...(lang ? { lang } : {}),
      mediaCount
    })
  }
  if (posts.size === 0 && malformed > 0) {
    throw new Error('X blogger media response carried no usable rows.')
  }
  return [...posts.values()]
}

export function xBloggerRawPayloadOf(post: XBloggerPost): XBloggerRawPayload {
  return {
    kind: 'x-blogger-post',
    id: post.id,
    handle: post.handle,
    ...(post.displayName ? { displayName: post.displayName } : {}),
    postedAt: post.postedAt,
    ...(post.postedAtRaw ? { postedAtRaw: post.postedAtRaw } : {}),
    url: post.url,
    text: post.text,
    ...(post.lang ? { lang: post.lang } : {}),
    mediaCount: post.mediaCount
  }
}

export function xBloggerRawRecordOf(input: {
  config: IntelligenceSourceConfig
  runId: string
  post: XBloggerPost
}): AppendRawRecordInput {
  const payload = xBloggerRawPayloadOf(input.post)
  const payloadBody = JSON.stringify(payload)
  return {
    sourceId: input.config.sourceId,
    runId: input.runId,
    externalId: input.post.id,
    sourceUrl: input.post.url,
    publishedAt: input.post.postedAt,
    publishedAtRaw: input.post.postedAtRaw ?? input.post.postedAt,
    payloadFormat: 'json',
    payloadRefType: 'inline',
    payloadBody,
    payloadHash: hashPayload(payloadBody),
    sourceDedupeKey: xBloggerDedupeKey(input.post.id),
    parserVersion: X_BLOGGERS_PARSER_VERSION,
    payloadMetaJson: JSON.stringify({
      handle: input.post.handle,
      ...(input.post.displayName ? { displayName: input.post.displayName } : {}),
      ...(input.post.lang ? { lang: input.post.lang } : {}),
      mediaCount: input.post.mediaCount
    })
  }
}

export function isXBloggerRawPayload(bodyText: string): boolean {
  if (!bodyText.trimStart().startsWith('{')) return false
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>
    return parsed.kind === 'x-blogger-post' && typeof parsed.id === 'string' && typeof parsed.text === 'string'
  } catch {
    return false
  }
}

export function parseXBloggerRawPayload(payload: unknown): ParsedIntelligenceRecord {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('X blogger payload is not an object.')
  }
  const record = payload as Partial<XBloggerRawPayload>
  const id = trimString(record.id)
  const handle = trimString(record.handle)
  const url = trimString(record.url)
  const posted = trimString(record.postedAt ?? record.postedAtRaw)
  const text = typeof record.text === 'string' ? record.text : ''
  const published = posted === undefined ? undefined : publishedAtOf(posted)
  if (!id || !handle || !url || published === undefined) {
    throw new Error('X blogger payload is missing an id, handle, url or publish time.')
  }
  const firstLine = text.split('\n').find((line) => line.trim().length > 0)?.trim() ?? ''
  const title = `@${handle}${firstLine ? ` · ${firstLine.slice(0, 80)}` : ''}`
  return {
    externalId: id,
    sourceUrl: url,
    publishedAtRaw: posted ?? published.publishedAt,
    publishedAt: published.publishedAt,
    title,
    summary: text,
    bodyText: text,
    bodyHash: hashPayload(text),
    eventType: 'blogger-post',
    severityHint: 'info',
    sourceMeta: {
      handle,
      ...(record.displayName ? { displayName: record.displayName } : {}),
      ...(record.lang ? { lang: record.lang } : {}),
      mediaCount: typeof record.mediaCount === 'number' ? record.mediaCount : 0
    }
  }
}

export function normalizeXBloggerItem(input: {
  config: IntelligenceSourceConfig
  parsed: ParsedIntelligenceRecord
  detectedAt: string
}): NormalizedIntelligenceItemDraft {
  const externalId = input.parsed.externalId ?? hashPayload(input.parsed.bodyText).slice(0, 16)
  return {
    canonicalDedupeKey: xBloggerDedupeKey(externalId),
    title: input.parsed.title,
    ...(input.parsed.summary ? { summary: input.parsed.summary } : {}),
    url: input.parsed.sourceUrl,
    publishedAt: input.parsed.publishedAt,
    detectedAt: input.detectedAt,
    eventType: input.parsed.eventType,
    severityHint: input.parsed.severityHint,
    clusterKey: `x-blogger:${input.config.sourceId}:${externalId}`,
    clusterType: 'news-event'
  }
}
