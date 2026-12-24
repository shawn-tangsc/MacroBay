/**
 * 本地 BM25 历史背景检索（r57 P1-2，2026-12-25）。
 *
 * 目的：判读一条新闻时，给它「过去同题背景」候选（只作背景，不是本次证据、禁止引用其中数字）。
 * 方法：拉丁词 + 中文双字切词，BM25（无新依赖）；索引从现有 news_sentiment / news_document /
 * news_material 的只读投影按需建在进程内（缓存按只读库文件的 mtime/size 失效），不建持久表、不改库。
 *
 * 约束：
 * - `as-of` 只用**更早**且保留期内的历史（publishedAt < 当前条目时刻，且不早于 lookback）；
 * - 排除当前 itemId 与归一化后的当前 URL（本地链接归一，不做标题/关键词去重）；
 * - top-k 默认 3；无命中的词不给分、无结果不注背景；
 * - 只进判读题面的背景区块，不进 evidenceRefs / 读数核对 / 触发闸 / 结论引用。
 */
import { join } from 'node:path'
import { statSync } from 'node:fs'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

export const NEWS_HISTORY_TOP_K = 3
export const NEWS_HISTORY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
export const NEWS_HISTORY_BACKGROUND_HEADING = '历史背景（只作背景；不是本次证据，禁止引用其中的数字或作为读数核对依据）：'

export type NewsHistoryDoc = Readonly<{
  itemId: string
  url?: string
  publishedAt: string
  title: string
  summary?: string
  bodyExcerpt?: string
  tags?: readonly string[]
}>

export type NewsHistoryHit = Readonly<{
  itemId: string
  url?: string
  publishedAt: string
  title: string
  summary?: string
  score: number
}>

export type NewsHistoryQuery = Readonly<{
  text: string
  beforeIso: string
  excludeItemId?: string
  excludeUrl?: string
  k?: number
  retentionMs?: number
}>

export type NewsHistoryLookup = (query: NewsHistoryQuery) => readonly NewsHistoryHit[]

export type NewsHistoryIndex = Readonly<{
  docs: readonly NewsHistoryDoc[]
  docFrequency: ReadonlyMap<string, number>
  termFrequency: readonly ReadonlyMap<string, number>[]
  documentLengths: readonly number[]
  averageLength: number
}>

const LATIN_WORD = /[a-z0-9]+/giu
const CJK_RUN = /[\u3400-\u9fff]+/gu

/** 拉丁词（小写）+ 中文双字切词（单字成段时取单字）。 */
export function tokenizeNewsText(text: string): readonly string[] {
  const tokens: string[] = []
  for (const match of text.toLowerCase().matchAll(LATIN_WORD)) {
    const word = match[0]
    if (word.length >= 2) tokens.push(word)
  }
  for (const match of text.matchAll(CJK_RUN)) {
    const run = match[0]
    if (run.length === 1) {
      tokens.push(run)
      continue
    }
    for (let index = 0; index + 2 <= run.length; index += 1) {
      tokens.push(run.slice(index, index + 2))
    }
  }
  return tokens
}

function docTextOf(doc: NewsHistoryDoc): string {
  return [doc.title, doc.summary ?? '', doc.bodyExcerpt ?? '', ...(doc.tags ?? [])].join(' ')
}

export function buildNewsHistoryIndex(docs: readonly NewsHistoryDoc[]): NewsHistoryIndex {
  const docFrequency = new Map<string, number>()
  const termFrequency: Array<ReadonlyMap<string, number>> = []
  const documentLengths: number[] = []
  for (const doc of docs) {
    const tokens = tokenizeNewsText(docTextOf(doc))
    const tf = new Map<string, number>()
    for (const token of tokens) tf.set(token, (tf.get(token) ?? 0) + 1)
    for (const token of tf.keys()) docFrequency.set(token, (docFrequency.get(token) ?? 0) + 1)
    termFrequency.push(tf)
    documentLengths.push(tokens.length)
  }
  const totalLength = documentLengths.reduce((sum, length) => sum + length, 0)
  return {
    docs,
    docFrequency,
    termFrequency,
    documentLengths,
    averageLength: docs.length === 0 ? 0 : totalLength / docs.length
  }
}

/** URL 归一：去掉 hash 与 utm_* 查询、小写主机、去掉末尾斜杠（仅用于排除当前文章，不做标题去重）。 */
export function normalizeNewsHistoryUrl(url: string | undefined): string | undefined {
  if (url === undefined) return undefined
  const trimmed = url.trim()
  if (trimmed.length === 0) return undefined
  try {
    const parsed = new URL(trimmed)
    parsed.hash = ''
    for (const key of [...parsed.searchParams.keys()]) {
      if (key.toLowerCase().startsWith('utm_')) parsed.searchParams.delete(key)
    }
    const pathname = parsed.pathname.replace(/\/+$/u, '')
    return `${parsed.protocol}//${parsed.host.toLowerCase()}${pathname}${parsed.search}`
  } catch {
    return trimmed.replace(/[#?].*$/u, '').replace(/\/+$/u, '')
  }
}

const BM25_K1 = 1.5
const BM25_B = 0.75

/** BM25 检索（只返回更早且保留期内的历史；排除当前 itemId 与归一化 URL；top-k）。 */
export function searchNewsHistory(index: NewsHistoryIndex, query: NewsHistoryQuery): readonly NewsHistoryHit[] {
  const beforeMs = Date.parse(query.beforeIso)
  if (!Number.isFinite(beforeMs)) return []
  const retentionMs = query.retentionMs ?? NEWS_HISTORY_RETENTION_MS
  const earliestMs = beforeMs - retentionMs
  const excludeUrl = normalizeNewsHistoryUrl(query.excludeUrl)
  const queryTokens = [...new Set(tokenizeNewsText(query.text))]
  if (queryTokens.length === 0 || index.docs.length === 0) return []
  const hits: Array<{ doc: NewsHistoryDoc; score: number }> = []
  const totalDocs = index.docs.length
  index.docs.forEach((doc, position) => {
    const publishedMs = Date.parse(doc.publishedAt)
    if (!Number.isFinite(publishedMs) || publishedMs >= beforeMs || publishedMs < earliestMs) return
    if (query.excludeItemId !== undefined && doc.itemId === query.excludeItemId) return
    const normalizedUrl = normalizeNewsHistoryUrl(doc.url)
    if (excludeUrl !== undefined && normalizedUrl !== undefined && normalizedUrl === excludeUrl) return
    const tf = index.termFrequency[position]!
    const length = index.documentLengths[position]!
    const average = index.averageLength > 0 ? index.averageLength : 1
    let score = 0
    for (const token of queryTokens) {
      const frequency = tf.get(token) ?? 0
      if (frequency === 0) continue
      const df = index.docFrequency.get(token) ?? 0
      const idf = Math.log(1 + (totalDocs - df + 0.5) / (df + 0.5))
      score += idf * ((frequency * (BM25_K1 + 1)) / (frequency + BM25_K1 * (1 - BM25_B + BM25_B * (length / average))))
    }
    if (score > 0) hits.push({ doc, score })
  })
  const k = Math.max(1, query.k ?? NEWS_HISTORY_TOP_K)
  return hits
    .sort((left, right) => right.score - left.score || right.doc.publishedAt.localeCompare(left.doc.publishedAt))
    .slice(0, k)
    .map(({ doc, score }) => ({
      itemId: doc.itemId,
      ...(doc.url === undefined ? {} : { url: doc.url }),
      publishedAt: doc.publishedAt,
      title: doc.title,
      ...(doc.summary === undefined ? {} : { summary: doc.summary }),
      score
    }))
}

/** 把 hits 拼成题面里的「历史背景」区块；没有命中返回 `undefined`（无结果不注背景）。 */
export function newsHistoryBackgroundBlock(hits: readonly NewsHistoryHit[]): string | undefined {
  if (hits.length === 0) return undefined
  const lines = hits.map((hit) => {
    const date = hit.publishedAt.slice(0, 10)
    const summary = hit.summary === undefined || hit.summary.trim().length === 0 ? '' : `：${hit.summary.trim()}`
    return `- ${date}｜${hit.title.trim()}${summary}`
  })
  return [NEWS_HISTORY_BACKGROUND_HEADING, ...lines].join('\n')
}

function parseTags(raw: unknown): readonly string[] {
  if (typeof raw !== 'string' || raw.length === 0) return []
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    const tags: string[] = []
    for (const entry of parsed) {
      if (typeof entry === 'string' && entry.trim().length > 0) tags.push(entry.trim())
      else if (entry !== null && typeof entry === 'object') {
        const record = entry as Record<string, unknown>
        for (const key of ['name', 'label', 'value', 'title']) {
          if (typeof record[key] === 'string' && (record[key] as string).trim().length > 0) {
            tags.push((record[key] as string).trim())
            break
          }
        }
      }
    }
    return tags
  } catch {
    return []
  }
}

/** 从现有 sqlite 的只读投影读历史文档（打不开/读失败 → 空列表，绝不抛进判读链）。 */
export function createNewsHistoryBm25Lookup(input: Readonly<{ dataDir: string }>): NewsHistoryLookup {
  let cachedKey = ''
  let cachedIndex: NewsHistoryIndex | undefined
  const fileSignature = (): string => {
    const parts: string[] = []
    for (const fileName of ['intelligence-news-sentiment.sqlite', 'intelligence-news-material.sqlite']) {
      try {
        const stat = statSync(join(input.dataDir, fileName))
        parts.push(`${fileName}:${stat.mtimeMs}:${stat.size}`)
      } catch {
        parts.push(`${fileName}:missing`)
      }
    }
    return parts.join('|')
  }
  const loadDocs = (beforeIso: string): readonly NewsHistoryDoc[] => {
    let database
    try {
      database = openSqliteDatabase(join(input.dataDir, 'intelligence-news-sentiment.sqlite'), { readOnly: true })
    } catch {
      return []
    }
    try {
      const earliest = new Date(Math.max(0, Date.parse(beforeIso) - NEWS_HISTORY_RETENTION_MS) || 0).toISOString()
      const rows = database.prepare(`
        select s.item_id, s.title, s.title_zh, s.fact_text, s.published_at, s.entities_json, s.symbols_json,
               d.url, d.body_text
        from news_sentiment s
        left join news_document d on d.item_id = s.item_id
        where s.scored_at = (select max(s2.scored_at) from news_sentiment s2 where s2.item_id = s.item_id)
          and s.published_at >= ? and s.published_at < ?
        order by s.published_at desc
        limit 1500
      `).all(earliest, beforeIso) as Array<Record<string, unknown>>
      return rows.flatMap((row) => {
        const itemId = typeof row.item_id === 'string' ? row.item_id : ''
        const publishedAt = typeof row.published_at === 'string' ? row.published_at : ''
        if (itemId.length === 0 || !Number.isFinite(Date.parse(publishedAt))) return []
        const title = (typeof row.title_zh === 'string' && row.title_zh.trim().length > 0
          ? row.title_zh
          : typeof row.title === 'string' ? row.title : '').trim()
        if (title.length === 0) return []
        const fact = typeof row.fact_text === 'string' ? row.fact_text.trim() : ''
        const body = typeof row.body_text === 'string' ? row.body_text.trim().slice(0, 600) : ''
        return [{
          itemId,
          ...(typeof row.url === 'string' && row.url.trim().length > 0 ? { url: row.url.trim() } : {}),
          publishedAt,
          title,
          ...(fact.length > 0 ? { summary: fact } : body.length > 0 ? { summary: body.slice(0, 160) } : {}),
          ...(body.length > 0 ? { bodyExcerpt: body } : {}),
          tags: [...parseTags(row.entities_json), ...parseTags(row.symbols_json)]
        }]
      })
    } catch {
      return []
    } finally {
      try { database.close() } catch { /* 只读句柄关闭失败不升级 */ }
    }
  }
  const indexFor = (beforeIso: string): NewsHistoryIndex => {
    const signature = `${beforeIso.slice(0, 13)}|${fileSignature()}`
    if (cachedIndex !== undefined && cachedKey === signature) return cachedIndex
    cachedIndex = buildNewsHistoryIndex(loadDocs(beforeIso))
    cachedKey = signature
    return cachedIndex
  }
  return (query) => {
    try {
      return searchNewsHistory(indexFor(query.beforeIso), query)
    } catch {
      return []
    }
  }
}
