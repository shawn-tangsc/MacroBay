/**
 * v17 迁移：`news_sentiment.strength` 去掉 NOT NULL（2026-12-13）。
 *
 * 为什么必须整表重建：SQLite 不支持 ALTER COLUMN 改约束。整段由 store 的升级事务包住，
 * 失败即回滚、一行不少；重跑安全（已经不是 NOT NULL 就直接返回）。
 * 单独成文件是因为 store 贴着 500 行门禁。
 */
import type { DatabaseSync } from 'node:sqlite'

/** v16 的列清单（顺序与建表一致），只有 strength 去掉 NOT NULL。 */
const STRENGTH_NULLABLE_COLUMNS = `
    item_id text not null,
    source_id text not null,
    published_at text not null,
    scored_at text not null,
    polarity text not null,
    strength integer check (strength between 1 and 5),
    confidence integer not null,
    symbols_json text not null,
    reason_code text not null,
    evidence_quote text,
    engine text not null,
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
  `

/**
 * 把 `news_sentiment.strength` 的 NOT NULL 去掉。
 *
 * 改名前先确认它仍是 NOT NULL，否则直接返回——重跑安全。整段由调用方的单事务包住，
 * 失败即回滚、行一行不少。
 */
export function dropStrengthNotNull(db: DatabaseSync): void {
  const columns = db.prepare('pragma table_info(news_sentiment)').all() as Array<{ name?: unknown; notnull?: unknown }>
  const strength = columns.find((column) => column.name === 'strength')
  if (strength === undefined || Number(strength.notnull) === 0) return
  const names = columns.map((column) => String(column.name))
  db.exec('alter table news_sentiment rename to news_sentiment_v16')
  db.exec('create table news_sentiment (' + STRENGTH_NULLABLE_COLUMNS + ')')
  db.exec(`insert into news_sentiment (${names.join(', ')}) select ${names.join(', ')} from news_sentiment_v16`)
  db.exec('drop table news_sentiment_v16')
}
