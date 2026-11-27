import { hashPayload } from '@platform/jobs'

import { normalizePublishedAt } from '../application/publishedAtNormalizer'
import { NEWS_BODY_MIN_CHARS, type ExtractedNewsBody } from '../news-sentiment/newsDocumentExtractor'
import type { AppendRawRecordInput } from '../schema/intelligenceRecord'
import type { IntelligenceSourceConfig } from '../schema/intelligenceSource'
import type { NormalizedIntelligenceItemDraft, ParsedIntelligenceRecord } from './sourceAdapter'

export const BINANCE_SQUARE_NEWS_PARSER_VERSION = 'binance-square-news-v1'

/** 广场新闻流的列表口（网页自己用的那条，无需凭据）。每页上限 20，按发布时间倒序。 */
export const BINANCE_SQUARE_NEWS_LIST_URL = 'https://www.binance.com/bapi/composite/v4/friendly/pgc/feed/news/list'

/** 单条正文口：`bodyTextOnly` 是纯文本正文，`firstReleaseTime` 是毫秒。 */
export const BINANCE_SQUARE_POST_URL_PREFIX = 'https://www.binance.com/bapi/composite/v4/friendly/pgc/content/'

/** 首次接入只回填最近这些天，避免一上来把几年历史灌进库。 */
const DEFAULT_MAX_AGE_DAYS = 3

export type BinanceSquareNewsPost = {
  postId: string
  title: string
  summary?: string
  url: string
  publishedAt: string
  publishedAtRaw: string
  author?: string
}

type BinanceSquareNewsRow = {
  id?: unknown
  title?: unknown
  subTitle?: unknown
  webLink?: unknown
  date?: unknown
  authorName?: unknown
  cardType?: unknown
  contentType?: unknown
}

type BinanceSquareNewsPayload = {
  code?: unknown
  data?: { vos?: unknown }
}

export function buildBinanceSquareNewsListUrl(config: IntelligenceSourceConfig): string {
  const url = new URL(String(config.adapterConfig.listUrl ?? BINANCE_SQUARE_NEWS_LIST_URL))
  const pageIndex = Number(config.adapterConfig.pageIndex)
  const pageSize = Number(config.adapterConfig.pageSize)
  url.searchParams.set('pageIndex', String(Number.isSafeInteger(pageIndex) && pageIndex > 0 ? pageIndex : 1))
  url.searchParams.set('pageSize', String(Number.isSafeInteger(pageSize) && pageSize > 0 ? pageSize : 20))
  return url.toString()
}

/**
 * 读 `data.vos[]`。形状变了就抛（整轮失败进源健康），单条缺 id/标题/链接的丢弃——
 * 「接口换了字段」和「今天真的没有新闻」在运行记录里必须长得不一样。
 */
export function parseBinanceSquareNewsResponse(
  bodyText: string,
  now: Date = new Date(),
  maxAgeDays: number = DEFAULT_MAX_AGE_DAYS
): BinanceSquareNewsPost[] {
  let payload: BinanceSquareNewsPayload
  try {
    payload = JSON.parse(bodyText) as BinanceSquareNewsPayload
  } catch {
    throw new Error('Binance Square news response was not JSON.')
  }
  if (payload?.code !== '000000') {
    throw new Error(`Binance Square news response carried code ${String(payload?.code)}.`)
  }
  const rows = payload.data?.vos
  if (!Array.isArray(rows)) {
    throw new Error('Binance Square news response carried no vos array.')
  }

  const posts = new Map<string, BinanceSquareNewsPost>()
  let skipped = 0
  for (const row of rows) {
    const read = readPost(row, now, maxAgeDays)
    // 「超出采集窗口」不是坏行：它只是这段时间没有新东西，和「接口字段换了」必须分开算。
    if (read.kind === 'out-of-window') continue
    if (read.kind === 'unusable') {
      skipped += 1
      continue
    }
    posts.set(read.post.postId, read.post)
  }
  if (skipped > 0 && posts.size === 0) {
    throw new Error('Binance Square news response carried no usable rows.')
  }
  return [...posts.values()]
}

type PostRead =
  | { kind: 'ok'; post: BinanceSquareNewsPost }
  | { kind: 'unusable' }
  | { kind: 'out-of-window' }

function readPost(row: unknown, now: Date, maxAgeDays: number): PostRead {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { kind: 'unusable' }
  const record = row as BinanceSquareNewsRow
  const postId = readId(record.id)
  const title = typeof record.title === 'string' ? record.title.trim() : ''
  const url = typeof record.webLink === 'string' ? record.webLink.trim() : ''
  const publishedMs = readPublishedMs(record.date)
  const publishedAt = publishedMs === undefined ? undefined : new Date(publishedMs).toISOString()
  if (!postId || !title || !isHttpUrl(url) || !publishedAt) return { kind: 'unusable' }
  if (!isWithinMaxAge(publishedAt, now, maxAgeDays)) return { kind: 'out-of-window' }

  const summary = typeof record.subTitle === 'string' && record.subTitle.trim() ? record.subTitle.trim() : undefined
  const author = typeof record.authorName === 'string' && record.authorName.trim() ? record.authorName.trim() : undefined
  return {
    kind: 'ok',
    post: {
      postId,
      title,
      ...(summary ? { summary } : {}),
      url,
      publishedAt,
      publishedAtRaw: String(record.date ?? ''),
      ...(author ? { author } : {})
    }
  }
}

function readId(value: unknown): string {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  return ''
}

/**
 * 列表口的 `date` 是**秒**（单条正文口才是毫秒）。两种都收：大于 1e12 当毫秒，否则当秒；
 * 纯数字串同理。别的写法按日期字符串解析。这里直接算毫秒，不走 `Date.parse("1795819556000")`
 * ——那种长数字串在 V8 里是 NaN，会把整页都判成没时间。
 */
function readPublishedMs(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return value > 1e12 ? Math.round(value) : Math.round(value * 1000)
  }
  if (typeof value === 'string' && value.trim()) {
    const trimmed = value.trim()
    const numeric = Number(trimmed)
    if (Number.isFinite(numeric) && numeric > 0) {
      return numeric > 1e12 ? Math.round(numeric) : Math.round(numeric * 1000)
    }
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

function isWithinMaxAge(publishedAt: string, now: Date, maxAgeDays: number): boolean {
  const publishedMs = Date.parse(publishedAt)
  if (!Number.isFinite(publishedMs)) return false
  const days = Number.isFinite(maxAgeDays) && maxAgeDays > 0 ? maxAgeDays : DEFAULT_MAX_AGE_DAYS
  return now.getTime() - publishedMs <= days * 24 * 60 * 60 * 1000
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' || url.protocol === 'http:'
  } catch {
    return false
  }
}

export function buildBinanceSquareNewsDedupeKey(postId: string): string {
  return `binance-square-news:${postId}`
}

export function binanceSquareNewsToRawRecords(input: {
  config: IntelligenceSourceConfig
  runId: string
  posts: BinanceSquareNewsPost[]
}): AppendRawRecordInput[] {
  return input.posts.map((post) => {
    const payloadBody = JSON.stringify(post)
    return {
      sourceId: input.config.sourceId,
      runId: input.runId,
      externalId: post.postId,
      sourceUrl: post.url,
      publishedAt: post.publishedAt,
      publishedAtRaw: post.publishedAtRaw,
      payloadFormat: 'json',
      payloadRefType: 'inline',
      payloadBody,
      payloadHash: hashPayload(payloadBody),
      sourceDedupeKey: buildBinanceSquareNewsDedupeKey(post.postId),
      parserVersion: BINANCE_SQUARE_NEWS_PARSER_VERSION
    }
  })
}

export function isBinanceSquareNewsPayload(bodyText: string): boolean {
  if (!bodyText.trimStart().startsWith('{')) return false
  try {
    const parsed = JSON.parse(bodyText) as Record<string, unknown>
    return typeof parsed.postId === 'string' && typeof parsed.url === 'string'
  } catch {
    return false
  }
}

export function parseBinanceSquareNewsPayload(payload: unknown): ParsedIntelligenceRecord {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Binance Square news payload is not an object.')
  }
  const record = payload as Partial<BinanceSquareNewsPost>
  const postId = typeof record.postId === 'string' ? record.postId.trim() : ''
  const url = typeof record.url === 'string' ? record.url.trim() : ''
  const title = typeof record.title === 'string' ? record.title.trim() : ''
  const publishedAt = normalizePublishedAt(String(record.publishedAt ?? ''))
  if (!postId || !url || !title || !publishedAt) {
    throw new Error('Binance Square news payload is missing an id, url, title or a valid publish time.')
  }

  const summary = typeof record.summary === 'string' && record.summary.trim() ? record.summary.trim() : undefined
  // 列表口不带正文；正文由抓取那一步按 id 取 detail，拿不到就退回标题+摘要（界面会如实标「正文有限」）。
  const bodyText = [title, summary].filter(Boolean).join('\n\n')
  return {
    externalId: postId,
    sourceUrl: url,
    publishedAtRaw: String(record.publishedAtRaw ?? record.publishedAt ?? ''),
    publishedAt,
    title,
    ...(summary ? { summary } : {}),
    bodyText,
    bodyHash: hashPayload(bodyText),
    eventType: 'news',
    severityHint: 'info'
  }
}

export function normalizeBinanceSquareNewsItem(input: {
  config: IntelligenceSourceConfig
  parsed: ParsedIntelligenceRecord
  detectedAt: string
}): NormalizedIntelligenceItemDraft {
  const externalId = input.parsed.externalId ?? hashPayload(input.parsed.bodyText).slice(0, 16)
  return {
    canonicalDedupeKey: `binance-square-news:${externalId}`,
    title: input.parsed.title,
    ...(input.parsed.summary ? { summary: input.parsed.summary } : {}),
    url: input.parsed.sourceUrl,
    publishedAt: input.parsed.publishedAt,
    detectedAt: input.detectedAt,
    eventType: input.parsed.eventType,
    severityHint: input.parsed.severityHint,
    clusterKey: `binance-square-news:${input.config.sourceId}:${externalId}`,
    clusterType: 'news-event'
  }
}

/** `https://www.binance.com/en/square/post/<id>` → `<id>`；不是广场帖就给 undefined。 */
export function binanceSquarePostIdFromUrl(url: string): string | undefined {
  try {
    const segments = new URL(url).pathname.split('/').filter(Boolean)
    const index = segments.indexOf('post')
    const candidate = index >= 0 ? segments[index + 1] : undefined
    return candidate && /^\d+$/.test(candidate) ? candidate : undefined
  } catch {
    return undefined
  }
}

export function binanceSquareContentDetailUrl(postId: string): string {
  return `${BINANCE_SQUARE_POST_URL_PREFIX}${encodeURIComponent(postId)}`
}

/**
 * 正文口的两种正文：`bodyTextOnly` 是纯文本（短讯常见 150~200 字），`body` 是富文本布局 JSON。
 * 只用前者；它不到 200 字就交回 `too-short`，判定退回标题+摘要——不在这里放宽门槛。
 */
export function extractBinanceSquareNewsBody(input: { json: string }): ExtractedNewsBody {
  let payload: unknown
  try {
    payload = JSON.parse(input.json)
  } catch {
    return { text: '', chars: 0, state: 'too-short' }
  }
  const data = (payload && typeof payload === 'object' ? (payload as { data?: unknown }).data : undefined)
  const bodyTextOnly = data && typeof data === 'object'
    ? (data as { bodyTextOnly?: unknown }).bodyTextOnly
    : undefined
  const text = typeof bodyTextOnly === 'string' ? bodyTextOnly.replace(/\s+\n/g, '\n').trim() : ''
  return {
    text,
    chars: text.length,
    state: text.length >= NEWS_BODY_MIN_CHARS ? 'available' : 'too-short'
  }
}