import { hashPayload } from '@platform/jobs'

import type {
  AppendRawRecordInput,
  IntelligenceSourceConfig,
  NormalizedIntelligenceItemDraft,
  ParsedIntelligenceRecord
} from '@capabilities/data-sources'

import type { BloggerMediaView } from '../contracts/bloggerMediaView'
import type { BloggerPostMetrics } from '../contracts/bloggerPosts'
import { normalizeXBloggerMediaFromApi } from './bloggerMedia'
import { readBloggerMetrics } from './bloggerMetrics'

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
export const X_BLOGGERS_PARSER_VERSION = 'x-bloggers-v3'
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
  /** 采集时接口返回的 6 项累计计数；缺/非法字段缺席。 */
  metrics?: BloggerPostMetrics
  /** 规范化后的媒体清单（photo 原图 / video·gif 封面；最多 4 条）。无可用媒体时省略。 */
  media?: readonly BloggerMediaView[]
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
  metrics?: BloggerPostMetrics
  media?: readonly BloggerMediaView[]
}>

export function xBloggerDedupeKey(statusId: string): string {
  return `x:post:${statusId}`
}

export function buildXBloggersMediaUrl(account: { restId: string }, apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/profile/id:${account.restId}/media`
}

/** 单帖状态地址（旧 raw payload 回填媒体时用；只接受数字 status id）。 */
export function buildXBloggerStatusUrl(statusId: string, apiBaseUrl: string): string | undefined {
  if (!/^\d+$/.test(statusId)) return undefined
  return `${apiBaseUrl.replace(/\/+$/, '')}/status/${statusId}`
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

type XBloggerRowResult =
  | Readonly<{ kind: 'post'; post: XBloggerPost }>
  | Readonly<{ kind: 'skip' }>
  | Readonly<{ kind: 'malformed' }>

function xBloggerRowResult(record: Record<string, unknown>, now: Date, maxAgeDays: number): XBloggerRowResult {
  if (record.reposted_by !== null && record.reposted_by !== undefined) return { kind: 'skip' }
  if (record.replying_to !== null && record.replying_to !== undefined) return { kind: 'skip' }
  const text = typeof record.text === 'string' ? record.text.trim() : ''
  if (text.length === 0) return { kind: 'skip' }
  const mediaCount = mediaCountOf(record.media)
  if (mediaCount === 0) return { kind: 'skip' }
  const media = normalizeXBloggerMediaFromApi(record.media)
  const id = readId(record.id)
  const author = record.author && typeof record.author === 'object'
    ? record.author as Record<string, unknown>
    : undefined
  const handle = trimString(author?.screen_name)
  const published = publishedAtOf(record.created_at ?? record.created_timestamp)
  if (!id || !handle || published === undefined) return { kind: 'malformed' }
  if (!isWithinMaxAge(published.publishedAt, now, maxAgeDays)) return { kind: 'skip' }
  const displayName = trimString(author?.name)
  const lang = trimString(record.lang)
  const metrics = readBloggerMetrics(record)
  return {
    kind: 'post',
    post: {
      id,
      handle,
      ...(displayName ? { displayName } : {}),
      postedAt: published.publishedAt,
      ...(published.publishedAtRaw ? { postedAtRaw: published.publishedAtRaw } : {}),
      url: xArticleStatusPermalink(handle, id),
      text,
      ...(lang ? { lang } : {}),
      mediaCount,
      ...(metrics === undefined ? {} : { metrics }),
      ...(media.length > 0 ? { media } : {})
    }
  }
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
    const result = xBloggerRowResult(row as Record<string, unknown>, now, maxAgeDays)
    if (result.kind === 'malformed') {
      malformed += 1
      continue
    }
    if (result.kind === 'skip') continue
    if (posts.has(result.post.id)) continue
    posts.set(result.post.id, result.post)
  }
  if (posts.size === 0 && malformed > 0) {
    throw new Error('X blogger media response carried no usable rows.')
  }
  return [...posts.values()]
}

/**
 * 解析 `/2/status/<statusId>` 单帖响应（只用于回填旧 raw record 的媒体）：
 * 与 `/media` 行同一套过滤口径；不合口径/超窗/坏响应返回 undefined，调用方保留旧记录。
 */
export function parseXBloggerSingleStatusResponse(
  bodyText: string,
  now: Date,
  maxAgeDays: number = X_BLOGGERS_DEFAULT_MAX_AGE_DAYS
): XBloggerPost | undefined {
  let payload: Record<string, unknown>
  try {
    payload = readApiPayload(bodyText, 'X blogger status')
  } catch {
    return undefined
  }
  const status = payload.status
  if (!status || typeof status !== 'object' || Array.isArray(status)) return undefined
  const result = xBloggerRowResult(status as Record<string, unknown>, now, maxAgeDays)
  return result.kind === 'post' ? result.post : undefined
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
    mediaCount: post.mediaCount,
    ...(post.metrics === undefined ? {} : { metrics: post.metrics }),
    ...(post.media && post.media.length > 0 ? { media: post.media } : {})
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
