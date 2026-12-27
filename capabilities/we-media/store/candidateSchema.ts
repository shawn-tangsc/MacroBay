import type { DatabaseSync } from 'node:sqlite'
import { createCandidateGrowthAlertSchema } from './candidateGrowthAlert'

/**
 * 候选池两表（S2/S3，技术方案 §三 3.2）：在现有 `publish-board.sqlite` 原地加表。
 * 八态固定为 pending_gate/gate_failed/pooled/picked/used/expired/rejected/discarded；
 * 旧 S2 库的 CHECK 仍是 stale（缺 expired）时，原地重建候选表（旧行保留，stale→expired），
 * 不删 decision 留痕；幂等；单事务。
 */
const CANDIDATE_COLUMNS = [
  'id', 'pool', 'content_kind', 'text', 'url', 'image_ref', 'image_state', 'image_error', 'title',
  'source_kind', 'source_ref', 'source_label', 'source_published_at', 'user_request',
  'provider_kind', 'provider_id', 'provider_label', 'event_at', 'entered_at', 'created_at', 'updated_at',
  'status', 'status_reason', 'status_by', 'status_at', 'can_write', 'validity_kind', 'validity_hours',
  'valid_until', 'validity_reason', 'judged_at', 'expired_at', 'picked_post_id', 'picked_by', 'picked_at',
  'used_at', 'gate_session_id', 'gate_claimed_at', 'gate_attempts', 'gate_last_error', 'gate_last_attempt_at',
  'idempotency_key', 'content_hash'
] as const

function candidateTableSql(tableName: string): string {
  return `create table if not exists ${tableName} (
    id                    text primary key,
    pool                  text not null check (pool in ('material','view')),
    content_kind          text not null check (content_kind in ('text','image','link')),
    text                  text not null default '',
    url                   text,
    image_ref             text,
    image_state           text not null default 'none' check (image_state in ('none','stored','failed')),
    image_error           text,
    title                 text,
    source_kind           text not null check (source_kind in ('news','analysis','published','external','user','unknown')),
    source_ref            text,
    source_label          text,
    source_published_at   integer,
    user_request          text,
    provider_kind         text not null check (provider_kind in ('module','agent','user')),
    provider_id           text not null,
    provider_label        text not null,
    event_at              integer,
    entered_at            integer not null,
    created_at            integer not null,
    updated_at            integer not null,
    status                text not null check (status in ('pending_gate','gate_failed','pooled','picked','used','expired','rejected','discarded')),
    status_reason         text,
    status_by             text,
    status_at             integer,
    can_write             text not null default 'writable' check (can_write in ('writable','unwritable')),
    validity_kind         text not null default 'none' check (validity_kind in ('duration','until_next_release','none')),
    validity_hours        integer,
    valid_until           integer,
    validity_reason       text,
    judged_at             integer,
    expired_at            integer,
    picked_post_id        text,
    picked_by             text,
    picked_at             integer,
    used_at               integer,
    gate_session_id       text,
    gate_claimed_at       integer,
    gate_attempts         integer not null default 0,
    gate_last_error       text,
    gate_last_attempt_at  integer,
    idempotency_key       text,
    content_hash          text not null,
    score_total           integer,
    score_audience        integer,
    score_hook            integer,
    score_wallet          integer,
    score_timing          integer,
    score_timing_until    integer,
    score_source          integer,
    score_writable        integer,
    score_money           integer,
    score_figure          integer,
    score_drama           integer,
    score_evidence        integer,
    scored_at             integer,
    score_content_hash    text,
    score_version         integer,
    score_origin          text,
    timeliness_kind       text,
    timeliness_anchor_at  integer,
    timeliness_reviewed_at integer,
    duplicate_of_candidate_id      text,
    supersedes_candidate_id        text,
    superseded_by_candidate_id     text,
    event_key                      text
  )`
}

function createCandidateIndexes(database: DatabaseSync): void {
  database.exec(`
    create index if not exists we_media_candidate_pool_status
      on we_media_candidate(status, pool, entered_at);
    create index if not exists we_media_candidate_picked
      on we_media_candidate(picked_post_id);
    create index if not exists we_media_candidate_idempotency
      on we_media_candidate(idempotency_key);
    create index if not exists we_media_candidate_valid_until
      on we_media_candidate(valid_until);
  `)
}

function migrateCandidateStatusCheck(database: DatabaseSync): void {
  const existing = database.prepare(
    "select sql from sqlite_master where type='table' and name = 'we_media_candidate'"
  ).get() as { sql?: string } | undefined
  if (existing?.sql === undefined || existing.sql.includes("'expired'")) return
  const fkOn = Number((database.prepare('pragma foreign_keys').get() as { foreign_keys?: number } | undefined)?.foreign_keys ?? 0) === 1
  if (fkOn) database.exec('pragma foreign_keys = off')
  database.exec('begin immediate')
  try {
    const table = 'we_media_candidate__rebuild'
    database.exec(candidateTableSql(table))
    const columns = CANDIDATE_COLUMNS.join(', ')
    const selectColumns = CANDIDATE_COLUMNS
      .map((column) => column === 'status'
        ? "case when status = 'stale' then 'expired' else status end"
        : column)
      .join(', ')
    database.exec(`insert into ${table} (${columns}) select ${selectColumns} from we_media_candidate`)
    database.exec('drop table we_media_candidate')
    database.exec(`alter table ${table} rename to we_media_candidate`)
    createCandidateIndexes(database)
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  } finally {
    if (fkOn) database.exec('pragma foreign_keys = on')
  }
}

export function createCandidateSchema(database: DatabaseSync): void {
  migrateCandidateStatusCheck(database)
  database.exec('begin immediate')
  try {
    database.exec(candidateTableSql('we_media_candidate'))
    createCandidateIndexes(database)
    database.exec(`
      create table if not exists we_media_candidate_decision (
        id                integer primary key autoincrement,
        candidate_id      text not null references we_media_candidate(id),
        kind              text not null check (kind in ('submit','gate','recheck','pick','used','unassign','discard','retry','expire')),
        from_status       text,
        to_status         text,
        outcome           text,
        can_write         text,
        validity_kind     text,
        validity_hours    integer,
        valid_until       integer,
        reason            text,
        decided_by_kind   text check (decided_by_kind in ('agent','user','module','system')),
        decided_by        text,
        session_id        text,
        related_candidate_id text,
        relation          text check (relation in ('duplicate-of','supersedes','superseded-by')),
        score_total       integer,
        score_dims_json   text,
        score_timing_until integer,
        timeliness_kind   text,
        timeliness_anchor_at integer,
        decided_at        integer not null
      );
      create index if not exists we_media_candidate_decision_candidate
        on we_media_candidate_decision(candidate_id, decided_at, id);
      create table if not exists we_media_candidate_pick_pass (
        pass        text primary key,
        created_at  integer not null,
        expires_at  integer not null,
        used_at     integer,
        "trigger"   text not null
      );
      create table if not exists we_media_candidate_score_batch (
        batch_id    text primary key,
        items_json  text not null,
        created_at  integer not null,
        expires_at  integer not null,
        used_at     integer
      );
      create table if not exists we_media_candidate_dedupe (
        key          text primary key,
        kind         text not null check (kind in ('url','title')),
        candidate_id text not null references we_media_candidate(id),
        created_at   integer not null
      );
    `)
    migrateCandidateDedupeColumns(database)
    migrateCandidateScoreColumns(database)
    migrateCandidateTimelinessColumns(database)
    createCandidateGrowthAlertSchema(database)
    database.exec('commit')
  } catch (error) {
    database.exec('rollback')
    throw error
  }
}

/**
 * 旧库原地补去重/同题列（§9.10，只加列、不重建、不回填）：
 * 候选表 4 列、decision 表 2 列。幂等；由 createCandidateSchema 在事务内调用。
 */
export function migrateCandidateDedupeColumns(database: DatabaseSync): void {
  const addMissing = (table: string, columns: readonly (readonly [string, string])[]): void => {
    const names = new Set((database.prepare(`pragma table_info(${table})`).all() as ReadonlyArray<Record<string, unknown>>)
      .map((column) => String(column.name)))
    if (names.size === 0) return
    for (const [name, type] of columns) {
      if (!names.has(name)) database.exec(`alter table ${table} add column ${name} ${type}`)
    }
  }
  addMissing('we_media_candidate', [
    ['duplicate_of_candidate_id', 'text'],
    ['supersedes_candidate_id', 'text'],
    ['superseded_by_candidate_id', 'text'],
    ['event_key', 'text']
  ])
  addMissing('we_media_candidate_decision', [
    ['related_candidate_id', 'text'],
    ['relation', "text check (relation in ('duplicate-of','supersedes','superseded-by'))"]
  ])
}

/** 旧库原地补评分列与补评批次表（§9.13，只加列/加表，不回填；旧行 score 为 null＝未评分）。 */
export function migrateCandidateScoreColumns(database: DatabaseSync): void {
  const addMissing = (table: string, columns: readonly (readonly [string, string])[]): void => {
    const names = new Set((database.prepare(`pragma table_info(${table})`).all() as ReadonlyArray<Record<string, unknown>>)
      .map((column) => String(column.name)))
    if (names.size === 0) return
    for (const [name, type] of columns) {
      if (!names.has(name)) database.exec(`alter table ${table} add column ${name} ${type}`)
    }
  }
  addMissing('we_media_candidate', [
    ['score_total', 'integer'],
    ['score_audience', 'integer'],
    ['score_hook', 'integer'],
    ['score_wallet', 'integer'],
    ['score_timing', 'integer'],
    ['score_timing_until', 'integer'],
    ['score_source', 'integer'],
    ['score_writable', 'integer'],
    ['score_money', 'integer'],
    ['score_figure', 'integer'],
    ['score_drama', 'integer'],
    ['score_evidence', 'integer'],
    ['scored_at', 'integer'],
    ['score_content_hash', 'text'],
    ['score_version', 'integer'],
    ['score_origin', 'text']
  ])
  addMissing('we_media_candidate_decision', [
    ['score_total', 'integer'],
    ['score_dims_json', 'text'],
    ['score_timing_until', 'integer']
  ])
  database.exec(`
    create table if not exists we_media_candidate_score_batch (
      batch_id    text primary key,
      items_json  text not null,
      created_at  integer not null,
      expires_at  integer not null,
      used_at     integer
    );
  `)
}

/** §9.17 旧库原地补时效声明/复评列与一次性复评批次表（只加列/加表，不回填；旧行 null=standard/未复评）。 */
export function migrateCandidateTimelinessColumns(database: DatabaseSync): void {
  const addMissing = (table: string, columns: readonly (readonly [string, string])[]): void => {
    const names = new Set((database.prepare(`pragma table_info(${table})`).all() as ReadonlyArray<Record<string, unknown>>)
      .map((column) => String(column.name)))
    if (names.size === 0) return
    for (const [name, type] of columns) {
      if (!names.has(name)) database.exec(`alter table ${table} add column ${name} ${type}`)
    }
  }
  addMissing('we_media_candidate', [
    ['timeliness_kind', 'text'],
    ['timeliness_anchor_at', 'integer'],
    ['timeliness_reviewed_at', 'integer']
  ])
  addMissing('we_media_candidate_decision', [
    ['timeliness_kind', 'text'],
    ['timeliness_anchor_at', 'integer']
  ])
  database.exec(`
    create table if not exists we_media_candidate_timeliness_batch (
      batch_id    text primary key,
      items_json  text not null,
      created_at  integer not null,
      expires_at  integer not null,
      used_at     integer
    );
  `)
}
