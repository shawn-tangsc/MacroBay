import type {
  IntelligenceSourceDefinition,
  IntelligenceSourceProfile,
  RawRecordStore
} from '@capabilities/data-sources'

import type {
  BloggerFeedQuery,
  BloggerFeedView,
  BloggerPostView
} from '../contracts/bloggerPosts'
import {
  BLOGGER_FEED_DEFAULT_LIMIT,
  BLOGGER_FEED_MATERIAL_MAX_LIMIT,
  BLOGGER_FEED_WINDOW_MS
} from '../contracts/bloggerPosts'
import { NEWS_SENTIMENT_LIMITS } from '../schema/newsSentiment'
import { trimString, xStatusIdFromUrl } from '../x-articles/xArticlesText'
import { readBloggerMediaFromPayload } from './bloggerMedia'
import { xArticlesAccountsOf } from '../x-articles/xArticlesParser'

export type BloggerFeedReaderDeps = Readonly<{
  rawRecordStore: Pick<RawRecordStore, 'listBySourceId' | 'readPayloadBody'>
  resolveDefinition: () => IntelligenceSourceDefinition | undefined
  resolveProfile: () => Promise<IntelligenceSourceProfile | undefined>
  now: () => string
}>

type BloggerMeta = Readonly<{
  handle?: string
  displayName?: string
  truncated?: boolean
}>

function readMeta(raw: string | undefined): BloggerMeta {
  if (!raw?.trim()) return {}
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const handle = trimString(parsed.handle)
    const displayName = trimString(parsed.displayName)
    return {
      ...(handle ? { handle } : {}),
      ...(displayName ? { displayName } : {}),
      ...(parsed.truncated === true ? { truncated: true } : {})
    }
  } catch {
    return {}
  }
}

function handleFromUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
    if (host !== 'x.com' && host !== 'twitter.com' && host !== 'mobile.twitter.com') return undefined
    return parsed.pathname.split('/').filter(Boolean)[0]
  } catch {
    return undefined
  }
}

function clampLimit(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : BLOGGER_FEED_DEFAULT_LIMIT
  return Math.max(1, Math.min(BLOGGER_FEED_MATERIAL_MAX_LIMIT, numeric))
}

/** 游标分页（按 postedAt desc, id desc）：游标就是不透明串，内容是上一页最后一条的 (postedAt, id)。 */
type BloggerFeedCursor = Readonly<{ postedAt: string; id: string }>

function encodeBloggerCursor(cursor: BloggerFeedCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

function decodeBloggerCursor(value: string): BloggerFeedCursor | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const row = parsed as Record<string, unknown>
    if (typeof row.postedAt !== 'string' || typeof row.id !== 'string' || row.id === '') return undefined
    const ms = Date.parse(row.postedAt)
    if (!Number.isFinite(ms)) return undefined
    return { postedAt: new Date(ms).toISOString(), id: row.id }
  } catch {
    return undefined
  }
}

/**
 * 博主帖只读读函数：页面 IPC 与巳蛇工具共用。
 *
 * 数据源是 raw record（sourceId='x-bloggers'，7 天保留）；不建新表、不读 news_sentiment。
 * - `empty` 的 cause 分开 no-whitelist / source-disabled / no-posts；
 * - raw payload 读不到/hash 不符 → 该条 `textState:'unreadable'`（text 为空串，不是没有文字）；
 * - 读库抛错 → `unavailable`（不画成 empty）；
 * - 游标分页：按 postedAt desc, id desc，`nextCursor` 只在 available 且还有下一页时给。
 */
export function createBloggerFeedReader(deps: BloggerFeedReaderDeps): (query?: BloggerFeedQuery) => Promise<BloggerFeedView> {
  return async (query: BloggerFeedQuery = {}): Promise<BloggerFeedView> => {
    const generatedAt = deps.now()
    const rawAsOf = typeof query.asOf === 'string' && query.asOf.trim().length > 0 ? query.asOf.trim() : generatedAt
    const asOfMs = Date.parse(rawAsOf)
    if (!Number.isFinite(asOfMs)) {
      return { state: 'unavailable', asOf: rawAsOf, generatedAt, reason: 'invalid-as-of' }
    }
    const asOf = new Date(asOfMs).toISOString()
    const cursorText = typeof query.cursor === 'string' && query.cursor.trim().length > 0 ? query.cursor.trim() : undefined
    const cursor = cursorText === undefined ? undefined : decodeBloggerCursor(cursorText)
    if (cursorText !== undefined && cursor === undefined) {
      return { state: 'unavailable', asOf, generatedAt, reason: 'invalid-cursor' }
    }
    try {
      const definition = deps.resolveDefinition()
      if (definition === undefined) {
        return { state: 'unavailable', asOf, generatedAt, reason: 'x-bloggers-source-not-registered' }
      }
      const accounts = xArticlesAccountsOf(definition.adapterConfig)
      if (accounts.length === 0) {
        return { state: 'empty', asOf, generatedAt, cause: 'no-whitelist' }
      }
      const profile = await deps.resolveProfile()
      if (profile?.enabled !== true || (definition.readiness ?? 'live') !== 'live') {
        return { state: 'empty', asOf, generatedAt, cause: 'source-disabled' }
      }
      const window = query.window === '24h' ? '24h' : '7d'
      const cutoffMs = asOfMs - BLOGGER_FEED_WINDOW_MS[window]
      const limit = clampLimit(query.limit)
      const wantedHandle = typeof query.handle === 'string' && query.handle.trim().length > 0
        ? query.handle.trim().replace(/^@/, '').toLowerCase()
        : undefined
      const wantedItemId = typeof query.itemId === 'string' && query.itemId.trim().length > 0 ? query.itemId.trim() : undefined

      const records = deps.rawRecordStore.listBySourceId('x-bloggers')
      const items: BloggerPostView[] = []
      for (const record of records) {
        const meta = readMeta(record.payloadMetaJson)
        const read = deps.rawRecordStore.readPayloadBody(record)
        let payload: Record<string, unknown> | undefined
        if (read.state === 'inline' || read.state === 'file') {
          try {
            const parsed = JSON.parse(read.body) as unknown
            if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
              && (parsed as Record<string, unknown>).kind === 'x-blogger-post') {
              payload = parsed as Record<string, unknown>
            }
          } catch {
            payload = undefined
          }
        }
        const id = trimString(payload?.id) ?? record.externalId ?? xStatusIdFromUrl(record.sourceUrl ?? '')
        const url = trimString(payload?.url) ?? record.sourceUrl
        const postedAtRaw = trimString(payload?.postedAt) ?? record.publishedAt
        const handle = trimString(payload?.handle) ?? meta.handle ?? handleFromUrl(url)
        if (!id || !url || !postedAtRaw || !handle) continue
        const postedMs = Date.parse(postedAtRaw)
        if (!Number.isFinite(postedMs) || postedMs > asOfMs || postedMs < cutoffMs) continue
        if (wantedHandle !== undefined && handle.toLowerCase() !== wantedHandle) continue
        if (wantedItemId !== undefined && wantedItemId !== id && wantedItemId !== record.rawRecordId && wantedItemId !== `x:post:${id}`) continue
        const rawText = typeof payload?.text === 'string' && payload.text.trim().length > 0 ? payload.text : undefined
        const textState: BloggerPostView['textState'] = rawText === undefined ? 'unreadable' : 'available'
        let text = rawText ?? ''
        let truncated = payload?.truncated === true || meta.truncated === true
        if (text.length > NEWS_SENTIMENT_LIMITS.bodyChars) {
          text = text.slice(0, NEWS_SENTIMENT_LIMITS.bodyChars)
          truncated = true
        }
        const displayName = trimString(payload?.displayName) ?? meta.displayName
        const media = readBloggerMediaFromPayload(payload?.media)
        items.push({
          id,
          handle,
          ...(displayName ? { displayName } : {}),
          postedAt: new Date(postedMs).toISOString(),
          url,
          text,
          textState,
          ...(truncated ? { truncated: true } : {}),
          ...(media.length > 0 ? { media } : {})
        })
      }
      items.sort((left, right) => right.postedAt.localeCompare(left.postedAt) || right.id.localeCompare(left.id))
      const after = cursor === undefined
        ? items
        : items.filter(item => item.postedAt < cursor.postedAt
          || (item.postedAt === cursor.postedAt && item.id < cursor.id))
      const limited = after.slice(0, limit)
      if (limited.length === 0) return { state: 'empty', asOf, generatedAt, cause: 'no-posts' }
      const last = limited[limited.length - 1]!
      const hasMore = after.length > limited.length
      return {
        state: 'available',
        asOf,
        generatedAt,
        items: limited,
        ...(hasMore ? { nextCursor: encodeBloggerCursor({ postedAt: last.postedAt, id: last.id }) } : {})
      }
    } catch (error) {
      return {
        state: 'unavailable',
        asOf,
        generatedAt,
        reason: error instanceof Error ? error.message : String(error)
      }
    }
  }
}
