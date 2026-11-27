import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  NewsBodyTranslationRecord,
  NewsDocumentRecord,
  NewsSentimentEntity,
  NewsSentimentRecord,
  NewsSentimentSymbol
} from '../schema/newsSentiment'
import { NEWS_SENTIMENT_LIMITS, isNewsPolarity, isNewsSymbol } from '../schema/newsSentiment'

export const newsSentimentStoragePolicy = Object.freeze({
  fileName: 'intelligence-news-sentiment.sqlite',
  /**
   * 存储版本：**只升级、不重建**。
   *
   * 判断是读者复盘要用的历史（`scored_at <= asOf` 取当天可见的那条），重建不出来——采集能重跑，
   * 但「那天模型怎么判的」重跑不会给出同一份答案。所以：
   * - **旧版本按列迁移**：v3 补 `entities_json` / `story_key` / `why_text`；最早一版还多一列
   *   `news_document.extraction_version`（not null、无默认），迁移时去掉，否则新写入必失败；
   * - **比当前更新的版本直接拒绝**：列的含义可能已经变了，盲读等于把别人的格式当自己的事实；
   * - **两种情况都不删一行**。推送账本仍独立存放（`intelligence-news-push-ledger.sqlite`），
   *   不随这里的版本走。
   */
  schemaVersion: 3
})

/** 表本身与版本无关；列补齐在 `upgradeLegacyShape`，索引要等列补齐之后才能建。 */
const CREATE_TABLES_SQL = `
  create table if not exists news_document (
    item_id text primary key,
    source_id text not null,
    url text not null,
    fetched_at text not null,
    body_text text,
    body_chars integer not null,
    state text not null check (state in ('available','too-short','failed')),
    failure_code text
  );
  create table if not exists news_sentiment (
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null check (polarity in ('bullish','bearish','neutral','mixed')),
    strength integer not null check (strength between 1 and 5),
    confidence integer not null check (confidence between 0 and 100),
    symbols_json text not null,
    reason_code text not null,
    evidence_quote text,
    engine text not null check (engine in ('model','rules')),
    model_ref text,
    prompt_version text,
    rule_id text,
    caveats_json text not null,
    entities_json text not null default '[]',
    story_key text,
    why_text text,
    primary key (item_id, scored_at)
  );
  create table if not exists news_body_translation (
    item_id text primary key,
    body_hash text not null,
    target_locale text not null,
    state text not null check (state in ('translated','failed')),
    title_text text,
    body_text text,
    provider_id text,
    model_id text,
    error_code text,
    translated_at text not null
  );
`

/** 旧版的 `news_sentiment` 没有 `story_key`，所以这一步必须在列补齐之后跑。 */
const CREATE_INDEXES_SQL = `
  create index if not exists idx_news_sentiment_published on news_sentiment(published_at);
  create index if not exists idx_news_sentiment_story on news_sentiment(story_key, published_at);
`

export type NewsSentimentStore = ReturnType<typeof createNewsSentimentSqliteStore>

const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * 舆情判断与正文的产品自有存储。判断按 `item_id + scored_at` 追加，查询取
 * `scored_at <= asOf` 的最新一条，因此历史复盘不会被之后的重新评分改写。
 */
export function createNewsSentimentSqliteStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = openNewsSentimentDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const storedVersion = readStorageVersion(db)
  if (storedVersion > newsSentimentStoragePolicy.schemaVersion) {
    // Fail closed. A newer shape may have redefined a column; reading it as today's would turn
    // another build's format into our facts. Leave every row for the newer build to read.
    throw new Error(`news-sentiment-storage-version-newer:${storedVersion}`)
  }
  if (storedVersion < newsSentimentStoragePolicy.schemaVersion) {
    // One transaction: rows stay, only missing columns are added. A failed upgrade rolls the
    // version back together with the DDL, so the next start retries instead of calling the file
    // current while it is only half migrated.
    db.exec('begin immediate')
    try {
      db.exec(CREATE_TABLES_SQL)
      upgradeLegacyShape(db)
      db.exec(`pragma user_version = ${newsSentimentStoragePolicy.schemaVersion}`)
      db.exec('commit')
    } catch (error) {
      db.exec('rollback')
      throw error
    }
  } else {
    // Already current: creating if absent is the only thing left to do (a `:memory:` store and a
    // file touched by an earlier run both take this path).
    db.exec(CREATE_TABLES_SQL)
  }
  db.exec(CREATE_INDEXES_SQL)
  try { db.exec('alter table news_body_translation add column title_text text') } catch { /* already migrated */ }

  return {
    clearAll(): void {
      db.exec('delete from news_sentiment; delete from news_document; delete from news_body_translation;')
    },

    upsertDocument(document: NewsDocumentRecord): void {
      assertDocument(document)
      db.prepare(`
        insert into news_document (item_id, source_id, url, fetched_at, body_text, body_chars, state, failure_code)
        values (?, ?, ?, ?, ?, ?, ?, ?)
        on conflict(item_id) do update set
          source_id=excluded.source_id, url=excluded.url, fetched_at=excluded.fetched_at,
          body_text=excluded.body_text, body_chars=excluded.body_chars,
          state=excluded.state,
          failure_code=excluded.failure_code
      `).run(
        document.itemId,
        document.sourceId,
        document.url,
        document.fetchedAt,
        document.bodyText ?? null,
        document.bodyChars,
        document.state,
        document.failureCode ?? null
      )
    },

    getBodyTranslation(itemId: string): NewsBodyTranslationRecord | undefined {
      const row = db.prepare('select * from news_body_translation where item_id = ?').get(itemId) as Record<string, unknown> | undefined
      return row ? toBodyTranslation(row) : undefined
    },

    upsertBodyTranslation(record: NewsBodyTranslationRecord): void {
      db.prepare(`
        insert into news_body_translation (item_id, body_hash, target_locale, state, title_text, body_text, provider_id, model_id, error_code, translated_at)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict(item_id) do update set
          body_hash=excluded.body_hash, target_locale=excluded.target_locale, state=excluded.state,
          title_text=excluded.title_text, body_text=excluded.body_text, provider_id=excluded.provider_id, model_id=excluded.model_id,
          error_code=excluded.error_code, translated_at=excluded.translated_at
      `).run(record.itemId, record.bodyHash, record.targetLocale, record.state, record.titleText ?? null, record.bodyText ?? null, record.providerId ?? null, record.modelId ?? null, record.errorCode ?? null, record.translatedAt)
    },

    getDocument(itemId: string): NewsDocumentRecord | undefined {
      const row = db
        .prepare('select * from news_document where item_id = ?')
        .get(itemId) as Record<string, unknown> | undefined
      return row ? toDocument(row) : undefined
    },

    upsertSentiment(record: NewsSentimentRecord): 'inserted' | 'unchanged' {
      assertSentiment(record)
      const existing = db
        .prepare(`
          select 1 from news_sentiment
          where item_id = ? and engine = ?
            and ifnull(model_ref,'') = ? and ifnull(prompt_version,'') = ? and ifnull(rule_id,'') = ?
          limit 1
        `)
        .get(record.itemId, record.engine, record.modelRef ?? '', record.promptVersion ?? '', record.ruleId ?? '')
      if (existing) return 'unchanged'

      db.prepare(`
        insert into news_sentiment (
          item_id, source_id, published_at, scored_at, polarity, strength, confidence,
          symbols_json, reason_code, evidence_quote, engine, model_ref, prompt_version, rule_id, caveats_json,
          entities_json, story_key, why_text
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        record.itemId,
        record.sourceId,
        record.publishedAt,
        record.scoredAt,
        record.polarity,
        record.strength,
        record.confidence,
        JSON.stringify(record.symbols),
        record.reasonCode,
        record.evidenceQuote ?? null,
        record.engine,
        record.modelRef ?? null,
        record.promptVersion ?? null,
        record.ruleId ?? null,
        JSON.stringify(record.caveats),
        JSON.stringify(record.entities ?? []),
        record.storyKey ?? null,
        record.why ?? null
      )
      return 'inserted'
    },

    getLatestSentiment(itemId: string, asOf: string): NewsSentimentRecord | undefined {
      const row = db
        .prepare(`
          select * from news_sentiment
          where item_id = ? and scored_at <= ?
          order by scored_at desc limit 1
        `)
        .get(itemId, asOf) as Record<string, unknown> | undefined
      return row ? toSentiment(row) : undefined
    },

    /**
     * 按**归并键**取一条新闻的最新判定（2026-11-27，模块闸与卡片共用）。
     *
     * 为什么不能拿窗口读去过滤：闸门每判一条就要读一次，`listLatestSentiment` 一次最多 500 行、
     * 还会被截断——用截断的结果判「这条不够强」就是把读不到写成事实。这里走
     * `idx_news_sentiment_story(story_key, published_at)`，一条就是一次查找。
     *
     * 空白键返回 `undefined`，不返回「全部里最新的一条」：没有归并键的条目本来就不会成为候选。
     *
     * **排序按「发布时刻最新」，不按评分时刻**（2026-11-27 真实事故）：同一件事里，凌晨那条
     * 可能因为补采而评得比中午那条更晚；按 `scored_at` 取「最新」，取到的反而是最早发布的旧闻，
     * 于是「发布晚于基线」的强新闻被旧闻拖住判成「还没启用」。发布时刻才是这件事的新旧，
     * 评分时刻只是我们什么时候看过它。`scored_at` 只作同一发布时刻的第二排序键。
     */
    getLatestSentimentByStoryKey(storyKey: string, asOf: string): NewsSentimentRecord | undefined {
      const key = storyKey.trim()
      if (key.length === 0) return undefined
      const row = db
        .prepare(`
          select * from news_sentiment
          where story_key = ? and scored_at <= ?
          order by published_at desc, scored_at desc limit 1
        `)
        .get(key, asOf) as Record<string, unknown> | undefined
      return row ? toSentiment(row) : undefined
    },

    listLatestSentiment(input: { from: string; to: string; limit?: number }): NewsSentimentRecord[] {
      const limit = Math.max(1, Math.min(input.limit ?? 500, 500))
      const rows = db
        .prepare(`
          select s.* from news_sentiment s
          join (
            select item_id, max(scored_at) as scored_at
            from news_sentiment
            where scored_at <= ?
            group by item_id
          ) latest on latest.item_id = s.item_id and latest.scored_at = s.scored_at
          where s.published_at >= ? and s.published_at <= ?
          order by s.published_at desc
          limit ?
        `)
        .all(input.to, input.from, input.to, limit) as Array<Record<string, unknown>>
      return rows.map(toSentiment)
    },

    /**
     * The retention pass, bounded per call.
     *
     * `maxRows` is one budget for the whole pass, spent on documents first: a store that has been kept
     * for a year has months of bodies to drop, and an unbounded delete would hold the write lock for
     * as long as that takes. Whatever does not fit waits for the next run — `capped` says so, rather
     * than letting the caller assume the pass finished.
     */
    purgeBefore(input: { documentsBefore: string; sentimentsBefore: string; maxRows?: number }): {
      documents: number
      sentiments: number
      capped: boolean
    } {
      assertIso(input.documentsBefore)
      assertIso(input.sentimentsBefore)
      const budget = Math.max(0, Math.floor(input.maxRows ?? Number.MAX_SAFE_INTEGER))
      const documents = deleteBefore(db, 'news_document', 'fetched_at', input.documentsBefore, budget)
      const sentiments = deleteBefore(db, 'news_sentiment', 'scored_at', input.sentimentsBefore, budget - documents)
      return { documents, sentiments, capped: documents + sentiments >= budget }
    }
  }
}

/**
 * `delete … limit` needs a SQLite build flag this runtime does not guarantee, so the keys are chosen
 * first and removed by primary rowid inside one transaction: a crash mid-pass leaves the rows, not a
 * half-deleted window.
 */
function deleteBefore(
  db: DatabaseSync,
  table: 'news_document' | 'news_sentiment',
  column: 'fetched_at' | 'scored_at',
  cutoff: string,
  limit: number
): number {
  if (limit <= 0) return 0
  const keys = db
    .prepare(`select rowid as row_id from ${table} where ${column} < ? limit ?`)
    .all(cutoff, limit) as Array<{ row_id: number }>
  if (keys.length === 0) return 0
  const remove = db.prepare(`delete from ${table} where rowid = ?`)
  db.exec('begin')
  try {
    for (const key of keys) remove.run(key.row_id)
    db.exec('commit')
  } catch (error) {
    db.exec('rollback')
    throw error
  }
  return keys.length
}

/**
 * 打开舆情库。**打不开不是「没有数据」**：原实现在这里删掉库文件再重建，一次文件锁、权限
 * 或损坏就把整库历史静默清空（0.4.2 存储审计 #1）。现在只报错，由上层把舆情降级为不可用。
 *
 * 只有认出「这文件已经不是一个 SQLite 库」时才先留一份 `.corrupt-*` 现场；留档失败同样拒绝
 * 继续——宁可这次打不开，也不拿一个空库顶替读者的历史。重建只走显式入口
 * `rebuildNewsSentiment`，这里绝不自动重建。
 */
export function openNewsSentimentDatabase(
  filePath: string,
  open: (path: string) => DatabaseSync = openSqliteDatabase
): DatabaseSync {
  try {
    return open(filePath)
  } catch (error) {
    if (filePath !== ':memory:' && isCorruptDatabaseError(error)) {
      quarantineCorruptDatabase(filePath)
    }
    throw new Error('news-sentiment-storage-unavailable', { cause: error })
  }
}

/** SQLite 说「这不是库 / 库已损坏」的原文；锁与权限不属于这一类，不能当损坏处理。 */
function isCorruptDatabaseError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /file is not a database|database disk image is malformed|SQLITE_NOTADB|SQLITE_CORRUPT/i.test(message)
}

/** 复制一份现场（含 WAL/SHM，尚未 checkpoint 的行也在里面）；复制失败直接抛，调用方拒绝继续。 */
function quarantineCorruptDatabase(filePath: string): void {
  const target = `${filePath}.corrupt-${Date.now()}`
  copyFileSync(filePath, target)
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(`${filePath}${suffix}`)) copyFileSync(`${filePath}${suffix}`, `${target}${suffix}`)
  }
}

function readStorageVersion(db: DatabaseSync): number {
  return Number((db.prepare('pragma user_version').get() as { user_version?: number }).user_version ?? 0)
}

function hasColumn(db: DatabaseSync, table: string, column: string): boolean {
  const rows = db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: unknown }>
  return rows.some((row) => row.name === column)
}

/** Idempotent on purpose: an interrupted migration must be safe to re-run on the next start. */
function upgradeLegacyShape(db: DatabaseSync): void {
  addColumnIfMissing(db, 'news_sentiment', 'entities_json', "text not null default '[]'")
  addColumnIfMissing(db, 'news_sentiment', 'story_key', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'why_text', 'text')
  // The earliest shape carried `news_document.extraction_version` as `not null` with no default.
  // Today's writes do not supply it, so the column has to go before the first document insert —
  // otherwise an upgraded file accepts reads and rejects every new body.
  if (hasColumn(db, 'news_document', 'extraction_version')) {
    db.exec('alter table news_document drop column extraction_version')
  }
}

function addColumnIfMissing(db: DatabaseSync, table: string, column: string, declaration: string): void {
  if (hasColumn(db, table, column)) return
  db.exec(`alter table ${table} add column ${column} ${declaration}`)
}

function toDocument(row: Record<string, unknown>): NewsDocumentRecord {
  return {
    itemId: String(row.item_id),
    sourceId: String(row.source_id),
    url: String(row.url),
    fetchedAt: String(row.fetched_at),
    ...(row.title_text == null ? {} : { titleText: String(row.title_text) }),
    ...(row.body_text == null ? {} : { bodyText: String(row.body_text) }),
    bodyChars: Number(row.body_chars),
    state: String(row.state) as NewsDocumentRecord['state'],
    ...(row.failure_code == null ? {} : { failureCode: String(row.failure_code) })
  }
}

function toBodyTranslation(row: Record<string, unknown>): NewsBodyTranslationRecord {
  return {
    itemId: String(row.item_id),
    bodyHash: String(row.body_hash),
    targetLocale: String(row.target_locale),
    state: String(row.state) as NewsBodyTranslationRecord['state'],
    ...(row.title_text == null ? {} : { titleText: String(row.title_text) }),
    ...(row.body_text == null ? {} : { bodyText: String(row.body_text) }),
    ...(row.provider_id == null ? {} : { providerId: String(row.provider_id) }),
    ...(row.model_id == null ? {} : { modelId: String(row.model_id) }),
    ...(row.error_code == null ? {} : { errorCode: String(row.error_code) }),
    translatedAt: String(row.translated_at)
  }
}

function toSentiment(row: Record<string, unknown>): NewsSentimentRecord {
  return {
    itemId: String(row.item_id),
    sourceId: String(row.source_id),
    publishedAt: String(row.published_at),
    scoredAt: String(row.scored_at),
    polarity: String(row.polarity) as NewsSentimentRecord['polarity'],
    strength: Number(row.strength),
    confidence: Number(row.confidence),
    symbols: parseJsonArray(row.symbols_json) as NewsSentimentSymbol[],
    reasonCode: String(row.reason_code),
    ...(row.evidence_quote == null ? {} : { evidenceQuote: String(row.evidence_quote) }),
    engine: String(row.engine) as NewsSentimentRecord['engine'],
    ...(row.model_ref == null ? {} : { modelRef: String(row.model_ref) }),
    ...(row.prompt_version == null ? {} : { promptVersion: String(row.prompt_version) }),
    ...(row.rule_id == null ? {} : { ruleId: String(row.rule_id) }),
    caveats: parseJsonArray(row.caveats_json) as string[],
    ...(row.entities_json == null ? {} : { entities: parseEntities(row.entities_json) }),
    ...(row.story_key == null ? {} : { storyKey: String(row.story_key) }),
    ...(row.why_text == null ? {} : { why: String(row.why_text) })
  }
}

/** 存进去的是规范化后的实体集；读回来的形状不认识就退回空集，绝不让坏数据变成归并依据。 */
function parseEntities(value: unknown): NewsSentimentEntity[] {
  const parsed = parseJsonArray(value)
  const entities: NewsSentimentEntity[] = []
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    if (typeof record.name !== 'string' || typeof record.kind !== 'string') continue
    if (!['person', 'org', 'bill', 'asset', 'event'].includes(record.kind)) continue
    entities.push({ name: record.name, kind: record.kind as NewsSentimentEntity['kind'] })
  }
  return entities
}

function parseJsonArray(value: unknown): unknown[] {
  try {
    const parsed = JSON.parse(String(value))
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

function assertDocument(document: NewsDocumentRecord): void {
  if (!document.itemId.trim() || !document.sourceId.trim()) throw new Error('invalid-news-document')
  if (document.state !== 'failed' && !document.url.trim()) throw new Error('invalid-news-document')
  assertIso(document.fetchedAt)
  if (!Number.isSafeInteger(document.bodyChars) || document.bodyChars < 0) throw new Error('invalid-news-document')
  if (!['available', 'too-short', 'failed'].includes(document.state)) throw new Error('invalid-news-document')
}

function assertSentiment(record: NewsSentimentRecord): void {
  if (!record.itemId.trim() || !record.sourceId.trim()) throw new Error('invalid-news-sentiment')
  assertIso(record.publishedAt)
  assertIso(record.scoredAt)
  if (!isNewsPolarity(record.polarity)) throw new Error('invalid-news-sentiment')
  if (!Number.isInteger(record.strength) || record.strength < 1 || record.strength > 5) {
    throw new Error('invalid-news-sentiment')
  }
  if (!Number.isInteger(record.confidence) || record.confidence < 0 || record.confidence > 100) {
    throw new Error('invalid-news-sentiment')
  }
  if (record.symbols.some((symbol) => !isNewsSymbol(symbol))) throw new Error('invalid-news-sentiment')
  if (record.engine !== 'model' && record.engine !== 'rules') throw new Error('invalid-news-sentiment')
  for (const entity of record.entities ?? []) {
    if (!entity.name.trim()) throw new Error('invalid-news-sentiment')
    if (!['person', 'org', 'bill', 'asset', 'event'].includes(entity.kind)) throw new Error('invalid-news-sentiment')
  }
  // 键的形状由 `storyKeyOf` 独占；写进来的东西不符合这个形状，就是有人绕过了合成函数。
  if (record.storyKey !== undefined && !/^story:\d{4}-\d{2}-\d{2}:.+$/.test(record.storyKey)) {
    throw new Error('invalid-news-sentiment')
  }
  if (record.why !== undefined && (record.why.trim().length === 0 || record.why.length > NEWS_SENTIMENT_LIMITS.whyChars)) {
    throw new Error('invalid-news-sentiment')
  }
}

function assertIso(value: string): void {
  if (!ISO_RE.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
    throw new Error('invalid-timestamp')
  }
}
