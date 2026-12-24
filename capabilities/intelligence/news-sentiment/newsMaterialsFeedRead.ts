import { join } from 'node:path'

import { createSourceCatalog, currentSourceRegistry } from '@capabilities/data-sources/browser'

import type { NewsCandidateMaterial, NewsMaterialsFeed, NewsMaterialsQuery } from '../contracts/postCandidateSource'
import { monkeyHandoffEventKeyOf } from '../contracts/monkeyHandoff'
import type { NewsSentimentRecord } from '../schema/newsSentiment'
import {
  createNewsMaterialStoreOrUndefined,
  readNewsMaterialsOf,
  type JudgedNewsMaterialItem,
  type NewsMaterialStore,
  type NewsMaterials
} from '../store/newsMaterialStore'
import type { NewsSentimentStore } from './newsSentimentStore'

/**
 * 新闻素材进候选池的列表读口（§9.7 / PRD v22 §2.10.3 / A65，2026-12-24）。
 *
 * 只读 intelligence 自己的 `news_material`（有 `source='interpretation'` 判读行的条目）并 join
 * 自己的 `news_sentiment` / `news_document` 取标题、来源、发布时间、链接；不新增表、不新建写口、
 * 不碰交接 / lead / 推送。
 *
 * 口径（2026-12-24 产品与架构定稿）：
 * - **窗口按 `publishedAt`（发布时间）**：`since` 给的是发布时间下限，不是判读时刻；
 * - 游标翻页按 `judgedAt desc, itemId desc`；
 * - 不按 confirmation / event_kind / 深读再筛（rumor 也进）；
 * - 标题中文优先（`title_zh` → 原题）；`text` = `fact_text`，缺则 `interpretation_fact`，
 *   两者皆空不送（不拿标题冒充正文）；`confirmation` 原值，缺行不出现。
 */
export const NEWS_MATERIALS_FEED_DEFAULT_LIMIT = 50
export const NEWS_MATERIALS_FEED_MAX_LIMIT = 200
/** 内部扫判读行的块大小（按 judgedAt desc, itemId desc 往后翻）。 */
const JUDGED_SCAN_CHUNK = 100

type NewsMaterialsCursor = Readonly<{ judgedAt: string; itemId: string }>

export type NewsMaterialsFeedSource = Readonly<{
  listJudgedItems: (input: Readonly<{ after?: NewsMaterialsCursor; limit: number }>) => readonly JudgedNewsMaterialItem[]
  readMaterials: (itemId: string) => NewsMaterials | undefined
  newestSentiment: (itemId: string) => Pick<NewsSentimentRecord, 'title' | 'titleZh' | 'sourceId' | 'publishedAt' | 'storyKey'> | undefined
  documentOf: (itemId: string) => Readonly<{ url: string; sourceId?: string }> | undefined
  sourceNameOf: (sourceId: string) => string | undefined
}>

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim() ?? ''
  return trimmed === '' ? undefined : trimmed
}

function encodeNewsMaterialsCursor(cursor: NewsMaterialsCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url')
}

function decodeNewsMaterialsCursor(value: string): NewsMaterialsCursor | undefined {
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
    const row = parsed as Record<string, unknown>
    if (typeof row.judgedAt !== 'string' || typeof row.itemId !== 'string' || row.itemId.trim() === '') return undefined
    const ms = Date.parse(row.judgedAt)
    if (!Number.isFinite(ms)) return undefined
    return { judgedAt: new Date(ms).toISOString(), itemId: row.itemId }
  } catch {
    return undefined
  }
}

function candidateOf(
  source: NewsMaterialsFeedSource,
  row: JudgedNewsMaterialItem,
  sinceMs: number | undefined
): NewsCandidateMaterial | undefined {
  const materials = source.readMaterials(row.itemId)
  if (materials === undefined) return undefined
  const sentiment = source.newestSentiment(row.itemId)
  const document = source.documentOf(row.itemId)
  const title = clean(materials.text.title_zh) ?? clean(materials.text.title)
    ?? clean(sentiment?.titleZh) ?? clean(sentiment?.title)
  const text = clean(materials.text.fact_text) ?? clean(materials.text.interpretation_fact)
  if (title === undefined || text === undefined) return undefined
  const sourceId = clean(sentiment?.sourceId) ?? clean(document?.sourceId)
  if (sourceId === undefined) return undefined
  const publishedAt = clean(sentiment?.publishedAt)
  if (sinceMs !== undefined) {
    const publishedMs = publishedAt === undefined ? Number.NaN : Date.parse(publishedAt)
    if (!Number.isFinite(publishedMs) || publishedMs < sinceMs) return undefined
  }
  const url = clean(document?.url)
  const sourceName = clean(source.sourceNameOf(sourceId))
  const confirmation = clean(materials.text.confirmation)
  const storyKey = clean(sentiment?.storyKey)
  return {
    itemId: row.itemId,
    title,
    text,
    ...(url === undefined ? {} : { url }),
    sourceId,
    ...(sourceName === undefined ? {} : { sourceName }),
    ...(publishedAt === undefined ? {} : { publishedAt }),
    judgedAt: row.judgedAt,
    ...(confirmation === undefined ? {} : { confirmation }),
    ...(storyKey === undefined ? {} : { storyKey }),
    ...(storyKey === undefined ? {} : { eventKey: monkeyHandoffEventKeyOf(storyKey) })
  }
}

export function readNewsMaterialsFeed(source: NewsMaterialsFeedSource, input: NewsMaterialsQuery = {}): NewsMaterialsFeed {
  let sinceMs: number | undefined
  if (input.since !== undefined) {
    const parsed = Date.parse(input.since)
    if (!Number.isFinite(parsed)) return { state: 'unavailable', reason: 'invalid-since' }
    sinceMs = parsed
  }
  const cursorText = input.cursor?.trim() ?? ''
  const after = cursorText === '' ? undefined : decodeNewsMaterialsCursor(cursorText)
  if (cursorText !== '' && after === undefined) return { state: 'unavailable', reason: 'invalid-cursor' }
  const requested = typeof input.limit === 'number' && Number.isFinite(input.limit)
    ? Math.floor(input.limit)
    : NEWS_MATERIALS_FEED_DEFAULT_LIMIT
  const limit = Math.max(1, Math.min(NEWS_MATERIALS_FEED_MAX_LIMIT, requested))

  const items: NewsCandidateMaterial[] = []
  let scanAfter = after
  let lastEmitted: NewsMaterialsCursor | undefined
  let hasMore = false
  for (;;) {
    const rows = source.listJudgedItems({
      ...(scanAfter === undefined ? {} : { after: scanAfter }),
      limit: JUDGED_SCAN_CHUNK
    })
    if (rows.length === 0) break
    for (const row of rows) {
      const item = candidateOf(source, row, sinceMs)
      if (item === undefined) continue
      if (items.length === limit) {
        hasMore = true
        break
      }
      items.push(item)
      lastEmitted = { judgedAt: row.judgedAt, itemId: row.itemId }
    }
    if (hasMore) break
    const lastRow = rows[rows.length - 1]!
    scanAfter = { judgedAt: lastRow.judgedAt, itemId: lastRow.itemId }
    if (rows.length < JUDGED_SCAN_CHUNK) break
  }

  if (items.length === 0) {
    // 第一页（没带游标）什么都挑不出来 = 窗口内没有已判读且可送的新闻；带游标的空页只是翻到头了。
    return after === undefined ? { state: 'empty', cause: 'no-judged' } : { state: 'available', items: [] }
  }
  return {
    state: 'available',
    items,
    ...(hasMore && lastEmitted !== undefined ? { nextCursor: encodeNewsMaterialsCursor(lastEmitted) } : {})
  }
}

function sourceNameOfFromCatalog(sourceId: string): string | undefined {
  try {
    const definition = createSourceCatalog(currentSourceRegistry().sourceCatalogEntries).get(sourceId)
    return clean(definition?.displayNameZh) ?? clean(definition?.displayName)
  } catch {
    return undefined
  }
}

export type NewsMaterialsFeedReader = (input?: NewsMaterialsQuery) => NewsMaterialsFeed

/**
 * 运行时装配用：素材库第一次用到时按 `dataDir` 打开（与读口同一份 SQLite 文件），
 * 新闻库走自建运行时现取的 `newsStore`（同一句柄，不另开库）；读失败/库打不开回 `unavailable`。
 */
export function createNewsMaterialsFeedReader(input: Readonly<{
  dataDir: () => string
  newsStore: () => Pick<NewsSentimentStore, 'getNewestSentiment' | 'getDocument'> | undefined
  sourceNameOf?: (sourceId: string) => string | undefined
}>): NewsMaterialsFeedReader {
  let opened = false
  let materialStore: NewsMaterialStore | undefined
  return (query = {}) => {
    if (!opened) {
      opened = true
      try {
        materialStore = createNewsMaterialStoreOrUndefined(join(input.dataDir(), 'intelligence-news-material.sqlite'))
      } catch {
        materialStore = undefined
      }
    }
    if (materialStore === undefined) return { state: 'unavailable', reason: 'news-material-store-unavailable' }
    const newsStore = input.newsStore()
    if (newsStore === undefined) return { state: 'unavailable', reason: 'news-store-unavailable' }
    const store = materialStore
    try {
      return readNewsMaterialsFeed({
        listJudgedItems: (args) => store.listJudgedItems({ ...args }),
        readMaterials: (itemId) => readNewsMaterialsOf(store, itemId),
        newestSentiment: (itemId) => newsStore.getNewestSentiment(itemId),
        documentOf: (itemId) => newsStore.getDocument(itemId),
        sourceNameOf: input.sourceNameOf ?? sourceNameOfFromCatalog
      }, query)
    } catch (error) {
      return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
    }
  }
}

let boundReader: NewsMaterialsFeedReader | undefined

export function setNewsMaterialsFeedReader(reader: NewsMaterialsFeedReader | undefined): void {
  boundReader = reader
}

export function readNewsMaterialsBound(input?: NewsMaterialsQuery): NewsMaterialsFeed {
  const reader = boundReader
  if (reader === undefined) return { state: 'unavailable', reason: 'news-materials-reader-unwired' }
  try {
    return reader(input)
  } catch (error) {
    return { state: 'unavailable', reason: error instanceof Error ? error.message : String(error) }
  }
}
