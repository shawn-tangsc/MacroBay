import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'

import type { RetainedStore } from '@capabilities/data-sources'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import {
  bloggerMetricsPolicy,
  type BloggerMetricCounts,
  type BloggerMetricLatest,
  type BloggerMetricSample
} from '../contracts/bloggerMetrics'
import type { BloggerPostMetrics } from '../contracts/bloggerPosts'

export const BLOGGER_METRICS_SCHEMA_VERSION = 1
export const BLOGGER_METRICS_FILE_NAME = 'intelligence-blogger-metrics.sqlite'

const METRIC_KEYS = ['views', 'replies', 'reposts', 'likes', 'bookmarks', 'quotes'] as const
type MetricKey = (typeof METRIC_KEYS)[number]

function validCount(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function cleanCounts(raw: unknown): BloggerPostMetrics | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const source = raw as Record<string, unknown>
  const counts: Partial<Record<MetricKey, number>> = {}
  for (const key of METRIC_KEYS) {
    const value = validCount(source[key])
    if (value !== undefined) counts[key] = value
  }
  return Object.keys(counts).length > 0 ? counts : undefined
}

function countsOfRow(row: Record<string, unknown>): BloggerMetricCounts {
  const counts: Partial<Record<MetricKey, number>> = {}
  for (const key of METRIC_KEYS) {
    const value = validCount(row[key])
    if (value !== undefined) counts[key] = value
  }
  return counts
}

function sampleOfRow(row: Record<string, unknown>): BloggerMetricSample {
  return {
    observedAt: String(row.observed_at),
    source: row.source === 'status' ? 'status' : 'media',
    counts: countsOfRow(row)
  }
}

function latestOfRow(row: Record<string, unknown>): BloggerMetricLatest {
  return {
    postKey: String(row.post_key),
    postId: String(row.post_id),
    handle: String(row.handle),
    url: String(row.url),
    postedAt: String(row.posted_at),
    observedAt: String(row.observed_at),
    source: row.source === 'status' ? 'status' : 'media',
    counts: countsOfRow(row),
    updatedAt: String(row.updated_at)
  }
}

export type BloggerMetricObservation = Readonly<{
  postKey: string
  postId: string
  handle: string
  url: string
  postedAt: string
  observedAt: string
  source: 'media' | 'status'
  counts: unknown
}>

export type BloggerMetricsStore = Readonly<{
  recordObservation: (input: BloggerMetricObservation) => Readonly<{ sample: boolean; latest: boolean }>
  latestByPostKeys: (postKeys: readonly string[]) => ReadonlyMap<string, BloggerMetricLatest>
  samplesForPost: (postKey: string, input?: Readonly<{ fromIso?: string; toIso?: string; limit?: number }>) => readonly BloggerMetricSample[]
  rotationCandidates: (input: Readonly<{ postedFromIso: string; postedToIso: string; beforeObservedAt: string; limit?: number }>) => readonly Readonly<{ postKey: string; postId: string }>[]
  deletePostMetrics: (postKey: string) => Readonly<{ samples: number; latest: number }>
  pruneMetrics: (atMs: number) => Readonly<{ samples: number; latest: number; ledger: number; capped: boolean }>
  close: () => void
}>

/**
 * 博主帖计数时间序列独立库（`intelligence-blogger-metrics.sqlite`，schema 1）。
 * 只存样本 / latest / 高增速提醒账本，不存正文或凭据；不重建、不寄存在 raw。
 */
export function createBloggerMetricsStore(filePath: string): BloggerMetricsStore {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db: DatabaseSync = openSqliteDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const versionRow = db.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const currentVersion = typeof versionRow?.user_version === 'number' ? versionRow.user_version : 0
  if (currentVersion > BLOGGER_METRICS_SCHEMA_VERSION) {
    db.close()
    throw new Error(`Blogger metrics storage version ${currentVersion} is newer than supported ${BLOGGER_METRICS_SCHEMA_VERSION}.`)
  }
  db.exec(`
    create table if not exists blogger_post_metric_sample (
      post_key    text not null,
      observed_at text not null,
      source      text not null check (source in ('media','status')),
      views integer, replies integer, reposts integer, likes integer, bookmarks integer, quotes integer,
      primary key (post_key, observed_at),
      check (views     is null or (typeof(views)     = 'integer' and views     >= 0)),
      check (replies   is null or (typeof(replies)   = 'integer' and replies   >= 0)),
      check (reposts   is null or (typeof(reposts)   = 'integer' and reposts   >= 0)),
      check (likes     is null or (typeof(likes)     = 'integer' and likes     >= 0)),
      check (bookmarks is null or (typeof(bookmarks) = 'integer' and bookmarks >= 0)),
      check (quotes    is null or (typeof(quotes)    = 'integer' and quotes    >= 0))
    );
    create index if not exists blogger_post_metric_sample_observed on blogger_post_metric_sample(observed_at);

    create table if not exists blogger_post_metric_latest (
      post_key    text primary key,
      post_id     text not null,
      handle      text not null,
      url         text not null,
      posted_at   text not null,
      observed_at text not null,
      source      text not null check (source in ('media','status')),
      views integer, replies integer, reposts integer, likes integer, bookmarks integer, quotes integer,
      updated_at  text not null,
      check (views is null or (typeof(views)='integer' and views >= 0)),
      check (replies is null or (typeof(replies)='integer' and replies >= 0)),
      check (reposts is null or (typeof(reposts)='integer' and reposts >= 0)),
      check (likes is null or (typeof(likes)='integer' and likes >= 0)),
      check (bookmarks is null or (typeof(bookmarks)='integer' and bookmarks >= 0)),
      check (quotes is null or (typeof(quotes)='integer' and quotes >= 0))
    );
    create index if not exists blogger_post_metric_latest_posted on blogger_post_metric_latest(posted_at);
    create index if not exists blogger_post_metric_latest_observed on blogger_post_metric_latest(observed_at);

    create table if not exists blogger_post_growth_push (
      post_key               text not null,
      channel                text not null check (channel in ('phone','we-media')),
      state                  text not null check (state in ('pending','sent','failed','triggered')),
      attempts               integer not null default 0,
      speed_per_hour         integer not null,
      age_band               text not null check (age_band in ('0-30m','30-60m','1-2h','2-4h','4-6h')),
      threshold_per_hour     integer not null,
      t0_observed_at         text not null,
      t1_observed_at         text not null,
      rendered_json          text,
      notification_record_id text,
      last_error             text,
      created_at             text not null,
      updated_at             text not null,
      primary key (post_key, channel)
    );
  `)
  if (currentVersion < BLOGGER_METRICS_SCHEMA_VERSION) {
    db.exec(`pragma user_version = ${BLOGGER_METRICS_SCHEMA_VERSION}`)
  }

  const upsertLatest = db.prepare(`
    insert into blogger_post_metric_latest (
      post_key, post_id, handle, url, posted_at, observed_at, source,
      views, replies, reposts, likes, bookmarks, quotes, updated_at
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    on conflict(post_key) do update set
      observed_at = excluded.observed_at,
      source = excluded.source,
      views = excluded.views, replies = excluded.replies, reposts = excluded.reposts,
      likes = excluded.likes, bookmarks = excluded.bookmarks, quotes = excluded.quotes,
      updated_at = excluded.updated_at
    where excluded.observed_at >= blogger_post_metric_latest.observed_at
  `)
  const insertSample = db.prepare(`
    insert or ignore into blogger_post_metric_sample (
      post_key, observed_at, source, views, replies, reposts, likes, bookmarks, quotes
    ) values (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)

  return {
    recordObservation(input) {
      const counts = cleanCounts(input.counts)
      if (counts === undefined) return { sample: false, latest: false }
      const postedMs = Date.parse(input.postedAt)
      const observedMs = Date.parse(input.observedAt)
      if (!Number.isFinite(observedMs)) return { sample: false, latest: false }
      const args = METRIC_KEYS.map((key) => counts[key] ?? null)
      let latest = false
      let sample = false
      db.exec('begin immediate')
      try {
        const latestRun = upsertLatest.run(
          input.postKey, input.postId, input.handle, input.url, input.postedAt, input.observedAt, input.source,
          ...args, input.observedAt
        )
        latest = Number(latestRun.changes) > 0
        if (Number.isFinite(postedMs)) {
          const ageMs = observedMs - postedMs
          if (ageMs >= 0 && ageMs <= bloggerMetricsPolicy.maxPostAgeMs) {
            const sampleRun = insertSample.run(input.postKey, input.observedAt, input.source, ...args)
            sample = Number(sampleRun.changes) > 0
          }
        }
        db.exec('commit')
      } catch (error) {
        db.exec('rollback')
        throw error
      }
      return { sample, latest }
    },
    latestByPostKeys(postKeys) {
      const result = new Map<string, BloggerMetricLatest>()
      const unique = [...new Set(postKeys)]
      if (unique.length === 0) return result
      const placeholders = unique.map(() => '?').join(',')
      const rows = db.prepare(`select * from blogger_post_metric_latest where post_key in (${placeholders})`).all(...unique) as Array<Record<string, unknown>>
      for (const row of rows) {
        const latest = latestOfRow(row)
        result.set(latest.postKey, latest)
      }
      return result
    },
    samplesForPost(postKey, input = {}) {
      const conditions = ['post_key = ?']
      const params: string[] = [postKey]
      if (input.fromIso !== undefined) { conditions.push('observed_at >= ?'); params.push(input.fromIso) }
      if (input.toIso !== undefined) { conditions.push('observed_at <= ?'); params.push(input.toIso) }
      const limit = input.limit === undefined ? bloggerMetricsPolicy.maxSeriesSamples : Math.max(1, Math.min(200, input.limit))
      const rows = db.prepare(`
        select * from blogger_post_metric_sample where ${conditions.join(' and ')}
        order by observed_at asc limit ?
      `).all(...params, limit) as Array<Record<string, unknown>>
      return rows.map(sampleOfRow)
    },
    rotationCandidates(input) {
      const limit = input.limit === undefined ? 50 : Math.max(1, Math.min(200, input.limit))
      const rows = db.prepare(`
        select post_key, post_id from blogger_post_metric_latest
        where posted_at >= ? and posted_at <= ? and observed_at < ?
        order by observed_at asc, post_key asc limit ?
      `).all(input.postedFromIso, input.postedToIso, input.beforeObservedAt, limit) as Array<Record<string, unknown>>
      return rows.map((row) => ({ postKey: String(row.post_key), postId: String(row.post_id) }))
    },
    deletePostMetrics(postKey) {
      const samples = Number(db.prepare('delete from blogger_post_metric_sample where post_key = ?').run(postKey).changes)
      const latest = Number(db.prepare('delete from blogger_post_metric_latest where post_key = ?').run(postKey).changes)
      return { samples, latest }
    },
    pruneMetrics(atMs) {
      const sampleCutoff = new Date(atMs - bloggerMetricsPolicy.sampleRetentionMs).toISOString()
      const latestCutoff = new Date(atMs - bloggerMetricsPolicy.latestRetentionMs).toISOString()
      const ledgerCutoff = new Date(atMs - bloggerMetricsPolicy.pushLedgerRetentionMs).toISOString()
      const samples = Number(db.prepare('delete from blogger_post_metric_sample where observed_at < ?').run(sampleCutoff).changes)
      const latest = Number(db.prepare('delete from blogger_post_metric_latest where observed_at < ?').run(latestCutoff).changes)
      const ledger = Number(db.prepare('delete from blogger_post_growth_push where created_at < ?').run(ledgerCutoff).changes)
      return { samples, latest, ledger, capped: false }
    },
    close() { db.close() }
  }
}

export function createBloggerMetricsRetentionTarget(store: Pick<BloggerMetricsStore, 'pruneMetrics'>): RetainedStore {
  return {
    retention: ({ atMs }) => {
      const result = store.pruneMetrics(atMs)
      return { thinned: 0, deleted: result.samples + result.latest + result.ledger, oldestKeptAtMs: null, capped: result.capped }
    },
    note: () => undefined
  }
}
