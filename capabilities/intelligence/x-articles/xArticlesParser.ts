import { hashPayload } from '@platform/jobs'

import type {
  AppendRawRecordInput,
  IntelligenceSourceConfig,
  NormalizedIntelligenceItemDraft,
  ParsedIntelligenceRecord
} from '@capabilities/data-sources'

import {
  articlePublishedAtOf,
  isWithinMaxAge,
  readApiPayload,
  readId,
  trimString,
  xArticleStatusPermalink,
  X_ARTICLES_DEFAULT_MAX_AGE_DAYS,
  type XArticleDetail
} from './xArticlesText'

export {
  articlePublishedAtOf,
  buildXArticleStatusUrl,
  extractXArticleBody,
  parseXArticleStatusResponse,
  xStatusIdFromUrl,
  xArticlesApiBaseUrlOf,
  X_ARTICLES_DEFAULT_MAX_AGE_DAYS,
  type XArticleDetail
} from './xArticlesText'

/**
 * `x-articles` 的列表解析、原始记录与归一化（Phase 1）。
 * 列表接口实测 `count` 不生效，按返回的实际条数处理；全部行都坏掉才抛，超窗不算坏行。
 */
export const X_ARTICLES_PARSER_VERSION = 'x-articles-v1'
export const X_ARTICLES_MAX_ACCOUNTS_PER_POLL = 20
export const X_ARTICLES_MAX_DETAILS_PER_POLL = 10
export const X_ARTICLES_MAX_REQUESTS_PER_ROUND = 30

export type XArticlesAccount = Readonly<{
  /** 数字 rest_id 是锚点。 */
  restId: string
  handle?: string
  label?: string
  tier?: string
}>

export type XArticleListEntry = Readonly<{
  articleId: string
  statusId: string
  title: string
  previewText?: string
  authorScreenName: string
  authorName?: string
  createdAt: string
  createdTimestamp: number
  lang?: string
}>

export type XArticleRawPayload = Readonly<{
  kind: 'x-article'
  articleId: string
  statusId: string
  title: string
  previewText?: string
  authorScreenName: string
  authorName?: string
  url: string
  publishedAt: string
  publishedAtRaw?: string
  lang?: string
  bodyText: string
  bodyChars: number
  truncated: boolean
  mediaLinks: readonly string[]
}>

export function xArticleDedupeKey(articleId: string): string {
  return `x:article:${articleId}`
}

/** 配置里的账号白名单：只认 `{ restId, handle?, label?, tier? }`，restId 必须是数字锚点。 */
export function xArticlesAccountsOf(adapterConfig: Readonly<Record<string, unknown>>): XArticlesAccount[] {
  const raw = adapterConfig.accounts
  if (!Array.isArray(raw)) return []
  const accounts: XArticlesAccount[] = []
  const seen = new Set<string>()
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const restId = readId(record.restId)
    if (!restId || seen.has(restId)) continue
    seen.add(restId)
    const handle = trimString(record.handle)?.replace(/^@/, '')
    const label = trimString(record.label)
    const tier = trimString(record.tier)
    accounts.push({
      restId,
      ...(handle ? { handle } : {}),
      ...(label ? { label } : {}),
      ...(tier ? { tier } : {})
    })
  }
  return accounts
}

export function buildXArticlesListUrl(account: XArticlesAccount, apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/profile/id:${account.restId}/articles`
}

/**
 * 解析 `/2/profile/id:<restId>/articles` 响应。`results` 是带 `article` 的帖子列表；
 * 全部行都坏掉才抛（整轮失败进源健康）；只是超出时间窗口不算坏行，返回空数组。
 */
export function parseXArticlesListResponse(
  bodyText: string,
  now: Date,
  maxAgeDays: number = X_ARTICLES_DEFAULT_MAX_AGE_DAYS
): XArticleListEntry[] {
  const payload = readApiPayload(bodyText, 'X Articles list')
  const results = payload.results
  if (!Array.isArray(results)) {
    throw new Error('X Articles list response carried no results array.')
  }
  const entries = new Map<string, XArticleListEntry>()
  let bad = 0
  for (const row of results) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) {
      bad += 1
      continue
    }
    const record = row as Record<string, unknown>
    const statusId = readId(record.id)
    const article = record.article && typeof record.article === 'object'
      ? record.article as Record<string, unknown>
      : undefined
    const articleId = readId(article?.id)
    const title = trimString(article?.title)
    const author = record.author && typeof record.author === 'object'
      ? record.author as Record<string, unknown>
      : undefined
    const authorScreenName = trimString(author?.screen_name)
    const published = articlePublishedAtOf(article?.created_at, record.created_at ?? record.created_timestamp)
    if (!statusId || !articleId || !title || !authorScreenName || published === undefined) {
      bad += 1
      continue
    }
    if (!isWithinMaxAge(published.publishedAt, now, maxAgeDays)) continue
    if (entries.has(articleId)) continue
    const previewText = trimString(article?.preview_text)
    const authorName = trimString(author?.name)
    const lang = trimString(record.lang)
    entries.set(articleId, {
      articleId,
      statusId,
      title,
      ...(previewText ? { previewText } : {}),
      authorScreenName,
      ...(authorName ? { authorName } : {}),
      createdAt: published.publishedAt,
      createdTimestamp: Date.parse(published.publishedAt),
      ...(lang ? { lang } : {})
    })
  }
  if (entries.size === 0 && bad > 0) {
    throw new Error('X Articles list response carried no usable rows.')
  }
  return [...entries.values()]
}

export function xArticleRawPayloadOf(detail: XArticleDetail): XArticleRawPayload {
  return {
    kind: 'x-article',
    articleId: detail.articleId,
    statusId: detail.statusId,
    title: detail.title,
    ...(detail.previewText ? { previewText: detail.previewText } : {}),
    authorScreenName: detail.authorScreenName,
    ...(detail.authorName ? { authorName: detail.authorName } : {}),
    url: xArticleStatusPermalink(detail.authorScreenName, detail.statusId),
    publishedAt: detail.createdAt,
    publishedAtRaw: detail.createdAt,
    ...(detail.lang ? { lang: detail.lang } : {}),
    bodyText: detail.bodyText,
    bodyChars: detail.bodyChars,
    truncated: detail.truncated,
    mediaLinks: detail.mediaLinks
  }
}

export function isXArticleRawPayload(bodyText: string): boolean {
  if (!bodyText.trimStart().startsWith('{')) return false
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>
    return parsed.kind === 'x-article' && typeof parsed.articleId === 'string' && typeof parsed.url === 'string'
  } catch {
    return false
  }
}

export function parseXArticleRawPayload(payload: unknown): ParsedIntelligenceRecord {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('X Article payload is not an object.')
  }
  const record = payload as Partial<XArticleRawPayload>
  const articleId = trimString(record.articleId)
  const title = trimString(record.title)
  const screenName = trimString(record.authorScreenName)
  const url = trimString(record.url)
  const publishedRaw = trimString(record.publishedAtRaw ?? record.publishedAt)
  const published = publishedRaw === undefined ? undefined : articlePublishedAtOf(publishedRaw, undefined)
  const bodyText = typeof record.bodyText === 'string' ? record.bodyText : ''
  if (!articleId || !title || !screenName || !url || published === undefined) {
    throw new Error('X Article payload is missing an article id, title, author, url or publish time.')
  }
  const summary = trimString(record.previewText)
  return {
    externalId: articleId,
    sourceUrl: url,
    publishedAtRaw: publishedRaw ?? published.publishedAt,
    publishedAt: published.publishedAt,
    title: `@${screenName} · ${title}`,
    ...(summary ? { summary } : {}),
    bodyText,
    bodyHash: hashPayload(bodyText),
    eventType: 'news',
    severityHint: 'info',
    sourceMeta: {
      articleId,
      statusId: record.statusId,
      authorScreenName: screenName,
      ...(record.lang ? { lang: record.lang } : {}),
      mediaLinks: Array.isArray(record.mediaLinks) ? record.mediaLinks : [],
      truncated: record.truncated === true
    }
  }
}

export function normalizeXArticleItem(input: {
  config: IntelligenceSourceConfig
  parsed: ParsedIntelligenceRecord
  detectedAt: string
}): NormalizedIntelligenceItemDraft {
  const externalId = input.parsed.externalId ?? hashPayload(input.parsed.bodyText).slice(0, 16)
  return {
    canonicalDedupeKey: xArticleDedupeKey(externalId),
    title: input.parsed.title,
    ...(input.parsed.summary ? { summary: input.parsed.summary } : {}),
    url: input.parsed.sourceUrl,
    publishedAt: input.parsed.publishedAt,
    detectedAt: input.detectedAt,
    eventType: input.parsed.eventType,
    severityHint: input.parsed.severityHint,
    clusterKey: `x-article:${input.config.sourceId}:${externalId}`,
    clusterType: 'news-event'
  }
}

export function xArticleRawRecordOf(input: {
  config: IntelligenceSourceConfig
  runId: string
  payload: XArticleRawPayload
}): AppendRawRecordInput {
  const payloadBody = JSON.stringify(input.payload)
  return {
    sourceId: input.config.sourceId,
    runId: input.runId,
    externalId: input.payload.articleId,
    sourceUrl: input.payload.url,
    publishedAt: input.payload.publishedAt,
    publishedAtRaw: input.payload.publishedAtRaw,
    payloadFormat: 'json',
    payloadRefType: 'inline',
    payloadBody,
    payloadHash: hashPayload(payloadBody),
    sourceDedupeKey: xArticleDedupeKey(input.payload.articleId),
    parserVersion: X_ARTICLES_PARSER_VERSION
  }
}
