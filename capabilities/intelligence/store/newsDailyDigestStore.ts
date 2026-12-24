/**
 * 每日「申猴情报摘要」的幂等记录库（r57 P1，2026-12-25）。
 *
 * 主键 `(local_date, time_zone)`：同一读者时区日期最多一条；生成一次后重跑只读旧记录、不重发。
 * 状态是闭集（`sent` / `skipped` / `failed`），原因码也是闭集（补充说明放 `reasonCode`，不塞进状态）。
 * 独立 SQLite（`intelligence-monkey-daily-digest.sqlite`），不随新闻库重建被清掉。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  DailyDigestCounts,
  NewsDailyDigestReasonCode,
  NewsDailyDigestRecordState
} from '../contracts/newsDailyDigest'

export const newsDailyDigestStorePolicy = Object.freeze({
  fileName: 'intelligence-monkey-daily-digest.sqlite',
  schemaVersion: 1
})

export type NewsDailyDigestRecord = Readonly<{
  localDate: string
  timeZone: string
  state: NewsDailyDigestRecordState
  reasonCode?: NewsDailyDigestReasonCode
  notificationRecordId?: string
  counts: DailyDigestCounts
  generatedAt: string
  updatedAt: string
}>

export type NewsDailyDigestStore = ReturnType<typeof createNewsDailyDigestStore>

const CREATE_TABLE_SQL = `
  create table if not exists monkey_daily_digest (
    local_date text not null,
    time_zone text not null,
    state text not null check (state in ('sent', 'skipped', 'failed')),
    reason_code text,
    notification_record_id text,
    news_count integer not null default 0,
    hot_topic_count integer not null default 0,
    blogger_view_count integer not null default 0,
    generated_at text not null,
    updated_at text not null,
    primary key (local_date, time_zone)
  );
`

const STATES: readonly NewsDailyDigestRecordState[] = ['sent', 'skipped', 'failed']

function recordOf(row: Record<string, unknown>): NewsDailyDigestRecord | undefined {
  if (typeof row.local_date !== 'string' || typeof row.time_zone !== 'string') return undefined
  const state = String(row.state) as NewsDailyDigestRecordState
  if (!STATES.includes(state)) return undefined
  if (typeof row.generated_at !== 'string' || typeof row.updated_at !== 'string') return undefined
  const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)
  return {
    localDate: row.local_date,
    timeZone: row.time_zone,
    state,
    ...(typeof row.reason_code === 'string' && row.reason_code.length > 0
      ? { reasonCode: row.reason_code as NewsDailyDigestReasonCode }
      : {}),
    ...(typeof row.notification_record_id === 'string' && row.notification_record_id.length > 0
      ? { notificationRecordId: row.notification_record_id }
      : {}),
    counts: {
      news: number(row.news_count),
      hotTopics: number(row.hot_topic_count),
      bloggerViews: number(row.blogger_view_count)
    },
    generatedAt: row.generated_at,
    updatedAt: row.updated_at
  }
}

export function createNewsDailyDigestStore(filePath: string) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const versionRow = db.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const currentVersion = typeof versionRow?.user_version === 'number' ? versionRow.user_version : 0
  if (currentVersion > newsDailyDigestStorePolicy.schemaVersion) {
    db.close()
    throw new Error('monkey-daily-digest-store-schema-newer-than-supported')
  }
  db.exec(CREATE_TABLE_SQL)
  if (currentVersion < newsDailyDigestStorePolicy.schemaVersion) {
    db.exec(`pragma user_version = ${newsDailyDigestStorePolicy.schemaVersion}`)
  }

  const get = (localDate: string, timeZone: string): NewsDailyDigestRecord | undefined => {
    const row = db.prepare('select * from monkey_daily_digest where local_date = ? and time_zone = ?')
      .get(localDate, timeZone) as Record<string, unknown> | undefined
    return row === undefined ? undefined : recordOf(row)
  }

  /**
   * 写入一条记录。已存在同一 `(localDate, timeZone)` 时不覆盖（先写的那条就是这一期的事实）；
   * 返回实际落在库里的记录。
   */
  const record = (input: NewsDailyDigestRecord): NewsDailyDigestRecord => {
    db.prepare(`
      insert or ignore into monkey_daily_digest
        (local_date, time_zone, state, reason_code, notification_record_id,
         news_count, hot_topic_count, blogger_view_count, generated_at, updated_at)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      input.localDate,
      input.timeZone,
      input.state,
      input.reasonCode ?? null,
      input.notificationRecordId ?? null,
      input.counts.news,
      input.counts.hotTopics,
      input.counts.bloggerViews,
      input.generatedAt,
      input.updatedAt
    )
    return get(input.localDate, input.timeZone) ?? input
  }

  const list = (): readonly NewsDailyDigestRecord[] => {
    const rows = db.prepare('select * from monkey_daily_digest order by local_date desc, time_zone asc')
      .all() as Array<Record<string, unknown>>
    return rows.flatMap((row) => {
      const parsed = recordOf(row)
      return parsed === undefined ? [] : [parsed]
    })
  }

  return { get, record, list }
}
