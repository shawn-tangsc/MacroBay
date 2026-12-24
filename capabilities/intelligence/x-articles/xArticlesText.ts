import { normalizePublishedAt } from '@capabilities/data-sources'

import { NEWS_BODY_MIN_CHARS, type ExtractedNewsBody } from '../news-sentiment/newsDocumentExtractor'
import { NEWS_SENTIMENT_LIMITS } from '../schema/newsSentiment'

/**
 * X 长文（X Article）的正文转换与公开读取端点（Phase 1）。
 *
 * 公开接口地址是源声明 `adapterConfig.apiBaseUrl` 里的集成数据，由适配器/正文分支读入；
 * 内部命名不引用服务名。`atomic` 块是媒体占位：不进正文，媒体链接只收集进元数据；
 * `entityMap` 的 http/https 链接转 `[文字](url)`，其它 scheme 只留文字。
 */
export const X_ARTICLES_DEFAULT_MAX_AGE_DAYS = 2
/** 早于 2000 年的发布时间视为接口占位值（实测 `article.created_at` 可能返回 1970-01-01）。 */
const MIN_VALID_ARTICLE_TIME_MS = Date.UTC(2000, 0, 1)

const X_ARTICLE_STATUS_ORIGIN = 'https://x.com'
const MEDIA_URL_KEYS = new Set(['url', 'original_img_url', 'preview_image_url', 'thumbnail_url', 'transcode_url', 'media_url_https'])

export type XArticleDetail = Readonly<{
  articleId: string
  statusId: string
  title: string
  previewText?: string
  authorScreenName: string
  authorName?: string
  createdAt: string
  createdTimestamp: number
  lang?: string
  bodyText: string
  bodyChars: number
  truncated: boolean
  mediaLinks: readonly string[]
}>

/** 从源声明 `adapterConfig` 读公开读取接口基址；必须是 http/https，否则视为未配置。 */
export function xArticlesApiBaseUrlOf(adapterConfig: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const raw = adapterConfig?.apiBaseUrl
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(trimmed)) return undefined
  return trimmed
}

export function buildXArticleStatusUrl(statusId: string, apiBaseUrl: string): string {
  return `${apiBaseUrl.replace(/\/+$/, '')}/status/${statusId}`
}

export function xArticleStatusPermalink(screenName: string, statusId: string): string {
  return `${X_ARTICLE_STATUS_ORIGIN}/${screenName}/status/${statusId}`
}

/** `https://x.com/<handle>/status/<id>` → `<id>`；不是 X 的状态链接返回 undefined。 */
export function xStatusIdFromUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') return undefined
    const segments = parsed.pathname.split('/').filter(Boolean)
    const index = segments.indexOf('status')
    const candidate = index >= 0 ? segments[index + 1] : undefined
    return candidate && /^\d+$/.test(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}

export function readApiPayload(bodyText: string, label: string): Record<string, unknown> {
  let payload: unknown
  try {
    payload = JSON.parse(bodyText)
  } catch {
    throw new Error(`${label} response was not JSON.`)
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error(`${label} response was not an object.`)
  }
  const record = payload as Record<string, unknown>
  if (record.code !== 200) {
    const message = trimString(record.message)
    throw new Error(`${label} response carried code ${String(record.code)}${message ? `: ${message}` : ''}.`)
  }
  return record
}

export function readId(value: unknown): string | undefined {
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return undefined
}

export function trimString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

export function publishedAtOf(raw: unknown): { publishedAt: string; publishedAtRaw: string } | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    const ms = raw >= 1e12 ? Math.round(raw) : Math.round(raw * 1000)
    return { publishedAt: new Date(ms).toISOString(), publishedAtRaw: String(raw) }
  }
  if (typeof raw === 'string' && raw.trim()) {
    const numeric = Number(raw.trim())
    if (Number.isFinite(numeric) && numeric > 0) {
      const ms = numeric >= 1e12 ? Math.round(numeric) : Math.round(numeric * 1000)
      return { publishedAt: new Date(ms).toISOString(), publishedAtRaw: raw.trim() }
    }
    const normalized = normalizePublishedAt(raw)
    return normalized === undefined ? undefined : { publishedAt: normalized, publishedAtRaw: raw.trim() }
  }
  return undefined
}

/**
 * 文章发布时间：优先 `article.created_at`；无效或早于 2000 年时回退外层帖子的
 * `created_at`/`created_timestamp`（实测 Binance/Coinbase/OKX/SECGov/Ethereum/CertiK
 * 的列表 `article.created_at` 是 1970 占位值，而帖子时间才是真实发布时间）。
 */
export function articlePublishedAtOf(
  articleRaw: unknown,
  postRaw: unknown
): { publishedAt: string; publishedAtRaw: string } | undefined {
  const articleTime = publishedAtOf(articleRaw)
  if (articleTime !== undefined && Date.parse(articleTime.publishedAt) >= MIN_VALID_ARTICLE_TIME_MS) {
    return articleTime
  }
  return publishedAtOf(postRaw) ?? articleTime
}

export function isWithinMaxAge(publishedAt: string, now: Date, maxAgeDays: number): boolean {
  const publishedMs = Date.parse(publishedAt)
  if (!Number.isFinite(publishedMs)) return false
  const days = Number.isFinite(maxAgeDays) && maxAgeDays > 0 ? maxAgeDays : X_ARTICLES_DEFAULT_MAX_AGE_DAYS
  return now.getTime() - publishedMs <= days * 24 * 60 * 60 * 1000
}

/**
 * 解析 `/2/status/<id>` 的 X Article 详情：`article.content.blocks` 转纯文本，
 * 媒体链接只进 `mediaLinks`，不写正文；超长截到新闻正文落库上限（`NEWS_SENTIMENT_LIMITS.bodyChars` = `NEWS_ENRICH_BODY_BUDGET`，8000）。
 */
export function parseXArticleStatusResponse(bodyText: string): XArticleDetail {
  const payload = readApiPayload(bodyText, 'X Article detail')
  const status = payload.status && typeof payload.status === 'object'
    ? payload.status as Record<string, unknown>
    : undefined
  const article = status?.article && typeof status.article === 'object'
    ? status.article as Record<string, unknown>
    : undefined
  if (!status || !article) throw new Error('X Article detail response carried no article.')
  const articleId = readId(article.id)
  const statusId = readId(status.id)
  const title = trimString(article.title)
  const author = status.author && typeof status.author === 'object'
    ? status.author as Record<string, unknown>
    : undefined
  const authorScreenName = trimString(author?.screen_name)
  const published = articlePublishedAtOf(article.created_at, status.created_at ?? status.created_timestamp)
  if (!articleId || !statusId || !title || !authorScreenName || published === undefined) {
    throw new Error('X Article detail response is missing an id, title, author or publish time.')
  }
  const content = article.content
  if (!content || typeof content !== 'object' || Array.isArray(content) || !Array.isArray((content as Record<string, unknown>).blocks)) {
    throw new Error('X Article detail response carried no content blocks.')
  }
  const body = renderArticleBlocks(content as { blocks: unknown[]; entityMap?: unknown }, NEWS_SENTIMENT_LIMITS.bodyChars)
  const previewText = trimString(article.preview_text)
  const authorName = trimString(author?.name)
  const lang = trimString(status.lang)
  const mediaLinks = collectMediaLinks([article.cover_media, article.media_entities, status.media])
  return {
    articleId,
    statusId,
    title,
    ...(previewText ? { previewText } : {}),
    authorScreenName,
    ...(authorName ? { authorName } : {}),
    createdAt: published.publishedAt,
    createdTimestamp: Date.parse(published.publishedAt),
    ...(lang ? { lang } : {}),
    bodyText: body.text,
    bodyChars: body.text.length,
    truncated: body.truncated,
    mediaLinks
  }
}

type EntityValue = { type?: unknown; data?: Record<string, unknown> }

function renderArticleBlocks(
  content: { blocks: unknown[]; entityMap?: unknown },
  maxChars: number
): { text: string; truncated: boolean } {
  const entities = new Map<string, EntityValue>()
  if (Array.isArray(content.entityMap)) {
    for (const entry of content.entityMap) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
      const record = entry as Record<string, unknown>
      const key = record.key
      const value = record.value
      if ((typeof key === 'string' || typeof key === 'number') && value && typeof value === 'object') {
        entities.set(String(key), value as EntityValue)
      }
    }
  }
  const parts: string[] = []
  for (const rawBlock of content.blocks) {
    if (!rawBlock || typeof rawBlock !== 'object' || Array.isArray(rawBlock)) continue
    const block = rawBlock as Record<string, unknown>
    if (block.type === 'atomic') continue
    const original = typeof block.text === 'string' ? block.text : ''
    if (original.trim().length === 0) continue
    const trimmed = applyEntityLinks(original, block.entityRanges, entities).trim()
    if (trimmed.length > 0) parts.push(trimmed)
  }
  const full = parts.join('\n\n')
  const truncated = full.length > maxChars
  return { text: truncated ? full.slice(0, maxChars) : full, truncated }
}

function applyEntityLinks(text: string, rawRanges: unknown, entities: ReadonlyMap<string, EntityValue>): string {
  if (!Array.isArray(rawRanges) || rawRanges.length === 0) return text
  const ranges = rawRanges.flatMap((raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return []
    const record = raw as Record<string, unknown>
    const offset = typeof record.offset === 'number' ? record.offset : NaN
    const length = typeof record.length === 'number' ? record.length : NaN
    const key = record.key
    if (!Number.isInteger(offset) || !Number.isInteger(length) || length <= 0) return []
    if (offset < 0 || offset + length > text.length) return []
    if (typeof key !== 'string' && typeof key !== 'number') return []
    return [{ offset, length, key: String(key) }]
  }).sort((left, right) => right.offset - left.offset)
  let out = text
  for (const range of ranges) {
    const target = httpTargetOfEntity(entities.get(range.key))
    if (target === undefined) continue
    const display = text.slice(range.offset, range.offset + range.length)
    if (display.trim().length === 0) continue
    out = `${out.slice(0, range.offset)}[${display}](${target})${out.slice(range.offset + range.length)}`
  }
  return out
}

function httpTargetOfEntity(entity: EntityValue | undefined): string | undefined {
  if (!entity) return undefined
  const data = entity.data && typeof entity.data === 'object' && !Array.isArray(entity.data) ? entity.data : undefined
  const direct = trimString(data?.url)
  const markdown = trimString(data?.markdown)
  const fromMarkdown = markdown === undefined ? undefined : /\]\((https?:\/\/[^)\s]+)\)/i.exec(markdown)?.[1]
  const candidate = direct ?? fromMarkdown
  if (candidate === undefined || !isHttpUrl(candidate)) return undefined
  return candidate
}

function collectMediaLinks(roots: readonly unknown[]): string[] {
  const links = new Set<string>()
  const visit = (value: unknown, key?: string): void => {
    if (typeof value === 'string') {
      if (key !== undefined && MEDIA_URL_KEYS.has(key) && isHttpUrl(value)) links.add(value)
      return
    }
    if (Array.isArray(value)) {
      for (const item of value) visit(item)
      return
    }
    if (!value || typeof value !== 'object') return
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) visit(child, childKey)
  }
  for (const root of roots) visit(root)
  return [...links]
}

/**
 * 正文补全（enrichment 的 structured 分支）：把 `/2/status/<id>` 的 JSON 变成正文。
 * 空正文返回 `too-short`（不是造正文）；解析失败让它抛出，由补正文流程落具名失败。
 */
export function extractXArticleBody(input: { json: string }): ExtractedNewsBody {
  const detail = parseXArticleStatusResponse(input.json)
  return {
    text: detail.bodyText,
    chars: detail.bodyChars,
    state: detail.bodyChars >= NEWS_BODY_MIN_CHARS ? 'available' : 'too-short'
  }
}
