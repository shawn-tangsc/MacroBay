/**
 * 事件交易 · SQLite store（`event-trade.sqlite`）：已发布判断版本与到期核对，append-only。
 *
 * 唯一写入点：发布路径写 event_trade_revisions；到期作业写 event_trade_reviews。
 * 已发布 revision / 已落 review 不改写；同键重复写幂等（不产生第二行、不改内容）。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type { EventTradeRevision, EventTradeReviewRecord } from '../contracts/eventTradeRecords'

export const eventTradeStorePolicy = Object.freeze({
  fileName: 'event-trade.sqlite',
  schemaVersion: 1
})

export type EventTradeWriteOutcome = 'inserted' | 'existing' | 'unavailable'
export type EventTradeStore = ReturnType<typeof createEventTradeSqliteStore>

const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
function isCanonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UTC.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function revisionProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const r = value as Partial<EventTradeRevision>
  if (typeof r.recordId !== 'string' || r.recordId.length === 0) return 'recordId'
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return 'version'
  if (r.action !== 'buy' && r.action !== 'sell') return 'action'
  if (r.confidence !== 'high' && r.confidence !== 'medium' && r.confidence !== 'low') return 'confidence'
  if (typeof r.directionProbability !== 'number' || !Number.isFinite(r.directionProbability) || r.directionProbability < 0 || r.directionProbability > 100) return 'directionProbability'
  if (!isCanonicalUtc(r.publishedAt) || !isCanonicalUtc(r.expiryDueAt)) return 'timestamps'
  if (r.entry === undefined || typeof r.entry.price !== 'number' || !Number.isFinite(r.entry.price) || r.entry.price <= 0 || !isCanonicalUtc(r.entry.at)) return 'entry'
  if (r.priceBasis === undefined || typeof r.priceBasis !== 'object') return 'priceBasis'
  return undefined
}

function reviewProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const r = value as Partial<EventTradeReviewRecord>
  if (typeof r.recordId !== 'string' || r.recordId.length === 0) return 'recordId'
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return 'version'
  if (typeof r.attempt !== 'number' || !Number.isInteger(r.attempt) || r.attempt < 1) return 'attempt'
  if (r.outcome !== 'hit' && r.outcome !== 'miss' && r.outcome !== 'stopped' && r.outcome !== 'unreviewed') return 'outcome'
  if (!isCanonicalUtc(r.computedAt)) return 'computedAt'
  if (r.exitPrice !== undefined && (typeof r.exitPrice !== 'number' || !Number.isFinite(r.exitPrice) || r.exitPrice <= 0)) return 'exitPrice'
  return undefined
}

function migrate(database: ReturnType<typeof openSqliteDatabase>): void {
  const row = database.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const current = typeof row?.user_version === 'number' ? row.user_version : 0
  if (current > eventTradeStorePolicy.schemaVersion) throw new Error('event-trade-store-schema-newer-than-supported')
  if (current < 1) {
    database.exec('begin immediate')
    try {
      database.exec(`
        create table if not exists event_trade_revisions (
          record_id text not null,
          version integer not null,
          published_at text not null,
          expiry_due_at text not null,
          payload_json text not null,
          primary key (record_id, version)
        );
        create table if not exists event_trade_reviews (
          record_id text not null,
          version integer not null,
          attempt integer not null,
          outcome text not null,
          computed_at text not null,
          payload_json text not null,
          primary key (record_id, version, attempt)
        );
        pragma user_version = 1;
      `)
      database.exec('commit')
    } catch (error) {
      try { database.exec('rollback') } catch { /* keep first failure */ }
      throw error
    }
  }
}

export function createEventTradeSqliteStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec('pragma synchronous = full;')
  migrate(database)

  return {
    appendRevision(revision: EventTradeRevision): EventTradeWriteOutcome {
      if (revisionProblem(revision) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          'insert or ignore into event_trade_revisions (record_id, version, published_at, expiry_due_at, payload_json) values (?, ?, ?, ?, ?)'
        ).run(revision.recordId, revision.version, revision.publishedAt, revision.expiryDueAt, JSON.stringify(revision))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },
    appendReview(review: EventTradeReviewRecord): EventTradeWriteOutcome {
      if (reviewProblem(review) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          'insert or ignore into event_trade_reviews (record_id, version, attempt, outcome, computed_at, payload_json) values (?, ?, ?, ?, ?, ?)'
        ).run(review.recordId, review.version, review.attempt, review.outcome, review.computedAt, JSON.stringify(review))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },
    readRevisions(): readonly EventTradeRevision[] | undefined {
      try {
        const rows = database.prepare('select payload_json from event_trade_revisions order by record_id asc, version asc').all() as Array<{ payload_json: string }>
        const revisions: EventTradeRevision[] = []
        for (const row of rows) {
          const parsed: unknown = JSON.parse(row.payload_json)
          if (revisionProblem(parsed) !== undefined) return undefined
          revisions.push(parsed as EventTradeRevision)
        }
        return revisions
      } catch {
        return undefined
      }
    },
    readReviews(): readonly EventTradeReviewRecord[] | undefined {
      try {
        const rows = database.prepare('select payload_json from event_trade_reviews order by record_id asc, version asc, attempt asc').all() as Array<{ payload_json: string }>
        const reviews: EventTradeReviewRecord[] = []
        for (const row of rows) {
          const parsed: unknown = JSON.parse(row.payload_json)
          if (reviewProblem(parsed) !== undefined) return undefined
          reviews.push(parsed as EventTradeReviewRecord)
        }
        return reviews
      } catch {
        return undefined
      }
    },
    close(): void {
      try { database.close() } catch { /* already closed */ }
    }
  }
}
