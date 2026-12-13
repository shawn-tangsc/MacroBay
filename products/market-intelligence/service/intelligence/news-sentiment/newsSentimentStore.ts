import { createSentimentAuxStores } from './newsSentimentAuxStores'
import { deleteBefore } from './newsSentimentDocumentStore'
import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  NewsDocumentRecord,
  NewsSentimentRecord
} from '../schema/newsSentiment'
import {
  NEWS_SENTIMENT_LIMITS,
  NEWS_SENTIMENT_MODEL_FAILURE_CODES,
  NEWS_SENTIMENT_SCORED_LANGUAGES,
  isNewsPolarity,
  isNewsSymbol
} from '../schema/newsSentiment'
import { scoringJsonOf, toDocument, toSentiment } from './newsSentimentRowMapping'
import { dropStrengthNotNull } from './newsSentimentV17Migration'
import { assertDocument, assertIso, assertSentiment } from './newsSentimentRecordValidation'

export const newsSentimentStoragePolicy = Object.freeze({
  fileName: 'intelligence-news-sentiment.sqlite',
  /**
   * 存储版本：**只升级、不重建**。
   *
   * 判断是读者复盘要用的历史（`scored_at <= asOf` 取当天可见的那条），重建不出来——采集能重跑，
   * 但「那天模型怎么判的」重跑不会给出同一份答案。所以：
   * - **旧版本按列迁移**：v3 补 `entities_json` / `story_key` / `why_text`；v4 补 `event_kind`
   *   （闭集事件类别，架构师 2026-12-02 审计阻断 1；旧行 `NULL` 读作 `other`，不重判、不拆散）；
   *   v5 补 `title` / `source_trust`（按条解读要按条目身份建组、拼身份行，这两项以前只有内存里有；
   *   旧行 `NULL`＝没记录，不编造）；
   *   v7 补 `scored_language` / `reason_text` / `reason_state` / `title_translation_state`（四问链路：
   *   评分那一刻的界面语言快照 + 判定理由 + 各自结局；旧行 `NULL`＝没记录，显示按旧口径回落）；
   *   同版本补 `confidence_missing`：`confidence` 是 not null 的老列，问不到置信时写 0 并用这一位
   *   记住「不可得」，读侧交回缺席——不把占位的 0 当成「很不确定」；
   *   v8 补 `fact_text` / `fact_quotes_json` / `fact_state`（用户 2026-12-09：事实摘取交本机小模型，
   *   申猴只做判断）；旧行 `NULL`＝没记录，读侧按「没有事实段」处理、下游回退读原文；
   *   v9 补 `fact_quotes_unverified_json`（引句对不上正文时只记录、不丢输出）与 `audience_tag`
   *   （「谁最关心」闭集编号，用户 2026-12-09）；v8 的库因为已停在 8，靠这一版补齐。
   *   v11 补 `deep_read` / `deep_read_reason`（用户 2026-12-10：本地小模型先判「这条值不值得升级给更深一层分析」。
   *   旧行 `NULL`＝没记录（那时还没有这一问），读侧不把它当成 `no`；
   *   v10 补 `fact_names_unverified_json`（事实句里在正文找不到原词的名字：只记录、不拦输出）
   *   与 `audience_raw`（受众那一问的原话；`audience_tag` 只是给读者看的短版，R67 要原文）。
   *   旧行 `NULL`＝没记录，读侧不拿短版冒充原文、也不把缺这列当成「没有未核名字」。
   *   最早一版还多一列
   *   `news_document.extraction_version`（not null、无默认），迁移时去掉，否则新写入必失败；
   * - **比当前更新的版本直接拒绝**：列的含义可能已经变了，盲读等于把别人的格式当自己的事实；
   * - **两种情况都不删一行**。推送账本仍独立存放（`intelligence-news-push-ledger.sqlite`），
   *   不随这里的版本走。
   */
  schemaVersion: 17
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
    body_source text,
    body_attempts integer,
    extract_path text,
    state text not null check (state in ('available','too-short','failed')),
    failure_code text
  );
  create table if not exists news_sentiment (
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null check (polarity in ('bullish','bearish','neutral','mixed')),
    strength integer check (strength between 1 and 5),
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
    event_kind text,
    title text,
    source_trust text,
    title_zh text,
    confidence_missing integer not null default 0,
    scored_language text,
    reason_text text,
    reason_state text,
    title_translation_state text,
    fact_text text,
    fact_quotes_json text,
    fact_quotes_unverified_json text,
    fact_names_unverified_json text,
    fact_state text,
    audience_tag text,
    audience_raw text,
    deep_read text,
    deep_read_reason text,
    strength_reason text,
    scoring_json text,
    primary key (item_id, scored_at)
  );
  /*
   * 退役（2026-12-06，用户定：舆情的标题翻译与正文翻译都不做了，读者直接看原文）：
   * news_body_translation 表保留、不 drop、旧数据不删，只停止读写。
   * 它做的是「把舆情正文/标题翻成界面语言并缓存」；现在界面直接显示原文，这条职责没有承接方。
   * 留着表是为了让历史行原样可查（回滚或人工核对），代码里不再有它的读口与写口；
   * 读者点「重新抓取所有正文」也不会再清它。
   */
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
  // 两张附属表（待升级、模型健康）先建：它们的补列在 `upgradeLegacyShape` 里，表得先在。
  const aux = createSentimentAuxStores(db)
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

  return {
    /** 待升级表（正文缺失 → 升级给申猴）：独立表、独立读写口，见 `newsSentimentEscalationStore`。 */
    ...aux,

    clearAll(): void {
      // `news_body_translation` 2026-12-06 退役：只停读写，重建也不清它的旧数据。
      db.exec('delete from news_sentiment; delete from news_document;')
    },

    upsertDocument(document: NewsDocumentRecord): void {
      assertDocument(document)
      db.prepare(`
        insert into news_document (item_id, source_id, url, fetched_at, body_text, body_chars, state, failure_code, body_source, body_attempts, extract_path)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        on conflict(item_id) do update set
          source_id=excluded.source_id, url=excluded.url, fetched_at=excluded.fetched_at,
          body_text=excluded.body_text, body_chars=excluded.body_chars,
          state=excluded.state,
          failure_code=excluded.failure_code, body_source=excluded.body_source, body_attempts=excluded.body_attempts, extract_path=excluded.extract_path
      `).run(
        document.itemId,
        document.sourceId,
        document.url,
        document.fetchedAt,
        document.bodyText ?? null,
        document.bodyChars,
        document.state,
        document.failureCode ?? null,
        document.bodySource ?? null,
        document.bodyAttempts ?? null,
        document.extractPath ?? null
      )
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
          entities_json, story_key, why_text, event_kind, title, source_trust, title_zh,
          confidence_missing, scored_language, reason_text, reason_state, title_translation_state,
          fact_text, fact_quotes_json, fact_quotes_unverified_json, fact_names_unverified_json, fact_state,
          audience_tag, audience_raw, deep_read, deep_read_reason, strength_reason, scoring_json
        ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        record.itemId,
        record.sourceId,
        record.publishedAt,
        record.scoredAt,
        record.polarity,
        record.strength ?? null, // strength 停写后落 NULL（列 v17 已可空），不写 0 冒充。
        // 问不到置信：老列是 not null，写 0 会看起来像「很不确定」，所以另用一位记住「不可得」。
        record.confidence ?? 0,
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
        record.why ?? null,
        record.eventKind ?? null,
        record.title ?? null,
        record.sourceTrust ?? null,
        record.titleZh ?? null,
        record.confidence == null ? 1 : 0,
        record.scoredLanguage ?? null,
        record.reasonText ?? null,
        record.reasonState ?? null,
        record.titleTranslationState ?? null,
        record.factText ?? null,
        record.factQuotes === undefined ? null : JSON.stringify(record.factQuotes),
        record.factQuotesUnverified === undefined ? null : JSON.stringify(record.factQuotesUnverified),
        record.factNamesUnverified === undefined ? null : JSON.stringify(record.factNamesUnverified),
        record.factState ?? null,
        record.audienceTag ?? null,
        record.audienceRaw ?? null,
        record.deepRead ?? null,
        record.deepReadReason ?? null,
        record.strengthReason ?? null,
        scoringJsonOf(record)
      )
      return 'inserted'
    },

    getLatestSentiment(itemId: string, asOf: string): NewsSentimentRecord | undefined {
      const row = db
        .prepare(`
          select * from news_sentiment
          where item_id = ? and scored_at <= ? and engine = 'model'
          order by scored_at desc limit 1
        `)
        .get(itemId, asOf) as Record<string, unknown> | undefined
      return row ? toSentiment(row) : undefined
    },

    /**
     * 按条目取**最新那条模型判定**，没有上界（殿行用，2026-12-11）。
     *
     * 为什么不复用 `getLatestSentiment(itemId, asOf)`：那个口要一个 `asOf`，而殿行是在运行
     * 结束那一刻写的，手里没有「这条新闻的判定时刻」——让写点自己造一个 `asOf` 就是第二份
     * 真相（拿发布时刻会读空，拿当前时刻是猜）。这里取 `scored_at` 最新，语义就是「这条新闻
     * 现在显示的那份判定」，与列表页一致。
     *
     * `engine = 'model'`：规则兜底行是历史脏数据，优先级低于模型判定（2026-12-07 事故）。
     */
    getNewestSentiment(itemId: string): NewsSentimentRecord | undefined {
      const row = db
        .prepare(`
          select * from news_sentiment
          where item_id = ? and engine = 'model'
          order by scored_at desc limit 1
        `)
        .get(itemId) as Record<string, unknown> | undefined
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
     *
     * **上界也必须用 `published_at`，不能用 `scored_at`**（2026-11-29 事故）：闸门传进来的 `asOf`
     * 是这条信号的**发布时刻**（`requestSignalAnalysis` 写进 payload），而判定总在发布之后几分钟
     * 才写下来。用 `scored_at <= asOf` 当天把每一条都筛成了空，冻结作业两次以
     * `analysis-news-sentiment-unavailable` 失败，账本那两行却已经算过一次额度。
     */
    getLatestSentimentByStoryKey(storyKey: string, asOf: string): NewsSentimentRecord | undefined {
      const key = storyKey.trim()
      if (key.length === 0) return undefined
      const row = db
        .prepare(`
          select * from (
            select s.*, row_number() over (
              partition by item_id order by scored_at desc
            ) as rn
            from news_sentiment s
            where story_key = ? and published_at <= ? and s.engine = 'model'
          )
          where rn = 1
          order by published_at desc, scored_at desc limit 1
        `)
        .get(key, asOf) as Record<string, unknown> | undefined
      return row ? toSentiment(row) : undefined
    },

    listLatestSentiment(input: { from: string; to: string; limit?: number }): NewsSentimentRecord[] {
      const limit = Math.max(1, Math.min(input.limit ?? 500, 500))
      // 同一条历史脏数据可能同时有 model 与 rules 两行：**按优先级取 model**，
      // 不是「谁后写谁赢」（2026-12-07 规则覆盖模型判定的事故）。
      const rows = db
        .prepare(`
          select * from (
            select s.*, row_number() over (
              partition by item_id order by scored_at desc
            ) as rn
            from news_sentiment s
            where s.scored_at <= ? and s.engine = 'model'
          )
          where rn = 1 and published_at >= ? and published_at <= ?
          order by published_at desc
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

export function openNewsSentimentDatabase(
  filePath: string,
  open: (path: string) => DatabaseSync = openSqliteDatabase
): DatabaseSync {
  try {
    return open(filePath)
  } catch (error) {
    // 损坏与「打不开」是两件事：前者现场已备份、要重建；后者重试可能就好。码必须传出去，
    // 不然界面只能合成一句「暂时不可用」，而版本比当前新那一类重试永远好不了。
    if (filePath !== ':memory:' && isCorruptDatabaseError(error)) {
      quarantineCorruptDatabase(filePath)
      throw new Error('news-sentiment-storage-corrupt', { cause: error })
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
  // v4：闭集事件类别。旧行留 `NULL`——读侧当 `other`，只按实体连边，不让一次迁移重判历史。
  addColumnIfMissing(db, 'news_sentiment', 'event_kind', 'text')
  // v5：标题与来源信任度。按条解读要按条目身份建组、拼身份行；旧行留 `NULL`＝「没记录」，
  // 读侧按「读不到」处理，**不编造**一个空标题（那是把没有写成有）。
  addColumnIfMissing(db, 'news_sentiment', 'title', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'source_trust', 'text')
  // v6：评分同一次调用顺带产出的中文标题（2026-12-07）。旧行留 NULL＝「没有译文」，
  // 读侧回落原文；不回溯重译、不让一次迁移改写历史判定。
  addColumnIfMissing(db, 'news_sentiment', 'title_zh', 'text')
  // v7：四问链路的记录列。`confidence_missing` 必须有默认值——老库里这一位的含义是「有置信」。
  addColumnIfMissing(db, 'news_sentiment', 'confidence_missing', 'integer not null default 0')
  addColumnIfMissing(db, 'news_sentiment', 'scored_language', 'text')
  addColumnIfMissing(db, 'news_document', 'body_source', 'text')
  addColumnIfMissing(db, 'news_document', 'body_attempts', 'integer')
  addColumnIfMissing(db, 'news_document', 'extract_path', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'reason_text', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'reason_state', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'title_translation_state', 'text')
  // v8：事实段（抽取，不是判断）。旧行没有这三列＝没有事实段，读侧回退读原文。
  addColumnIfMissing(db, 'news_sentiment', 'fact_text', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'fact_quotes_json', 'text')
  // v9：v8 库里没有这一列（上一版是在 v8 内追加的），这里补上；同版加受众标签。
  addColumnIfMissing(db, 'news_sentiment', 'fact_quotes_unverified_json', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'audience_tag', 'text')
  // v10：事实句里未核的名字 + 受众原话。旧行 NULL＝没记录（不是「核过没问题」）。
  addColumnIfMissing(db, 'news_sentiment', 'fact_names_unverified_json', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'audience_raw', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'fact_state', 'text')
  // v11：深读闸的结论与一句理由。旧行 NULL＝没记录。
  // v13：待升级行补发布时间（时新窗要用；旧行 NULL＝不知道，不拿升级时刻冲当）。
  addColumnIfMissing(db, 'news_sentiment_escalation', 'published_at', 'text')
  // v14：模型暂停的原因（自己关了 vs 模型不可用）。旧行 NULL＝不知道。
  addColumnIfMissing(db, 'news_sentiment_model_health', 'cause', 'text')
  // v15：强度依据（只对要推送的条目问）。旧行 NULL＝没记录。
  addColumnIfMissing(db, 'news_sentiment', 'strength_reason', 'text')
  // v16：标签/量级附加信息。**必须与库同步进 HEAD**——跑了又撤会让存储 fail-closed。旧行 NULL＝没记录。
  addColumnIfMissing(db, 'news_sentiment', 'scoring_json', 'text')
  // v17：`strength` 改可空（量级改成 GDELT 三字段后这一位不再由评分写）。
  // SQLite 不能 ALTER 掉 NOT NULL，只能重建表：同事务、按原列序整行搬、不删任何行；
  // 迁移中途失败就整笔回滚，下一轮重试（幂等：只在仍是 NOT NULL 时做）。
  dropStrengthNotNull(db)
  addColumnIfMissing(db, 'news_sentiment', 'deep_read', 'text')
  addColumnIfMissing(db, 'news_sentiment', 'deep_read_reason', 'text')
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
