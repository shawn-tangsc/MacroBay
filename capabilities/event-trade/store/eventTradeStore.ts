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
import type { EventWorkRecord, EventWorkStatus } from '../contracts/monkeyHandoff'
import type { EventTradePhase, EventTradePhaseRun } from '../contracts/eventTradePhases'

export const eventTradeStorePolicy = Object.freeze({
  fileName: 'event-trade.sqlite',
  /** v2：新增 `event_trade_event_works`（申猴交接接收后的事件工作状态，按 eventKey 幂等）。 */
  /** v3：新增 `event_trade_phase_runs`（plan / conclusion / expiry-review 相位请求幂等记录）。 */
  schemaVersion: 3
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

const EVENT_WORK_STATUSES: readonly EventWorkStatus[] = ['lead-observed', 'event-received', 'triggered', 'background']

function eventWorkProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const w = value as Partial<EventWorkRecord>
  if (typeof w.eventKey !== 'string' || !w.eventKey.startsWith('monkey:')) return 'eventKey'
  if (typeof w.handoffId !== 'string' || w.handoffId.length === 0) return 'handoffId'
  if (w.kind !== 'event' && w.kind !== 'lead') return 'kind'
  if (w.status === undefined || !EVENT_WORK_STATUSES.includes(w.status)) return 'status'
  if (typeof w.title !== 'string') return 'title'
  if (w.kind === 'event' && w.confirmation !== 'official' && w.confirmation !== 'multi-source' && w.confirmation !== 'rumor') return 'confirmation'
  if (w.kind === 'lead' && w.confirmation !== null) return 'confirmation'
  if (w.confirmedAt !== null && !isCanonicalUtc(w.confirmedAt)) return 'confirmedAt'
  if (!isCanonicalUtc(w.firstSeenAt) || !isCanonicalUtc(w.dataCutoff) || !isCanonicalUtc(w.updatedAt)) return 'timestamps'
  if (!Array.isArray(w.affectedSymbols) || !w.affectedSymbols.every((symbol) => typeof symbol === 'string')) return 'affectedSymbols'
  if (!Array.isArray(w.eligibleInstruments) || !Array.isArray(w.outOfPool)) return 'instruments'
  return undefined
}

const EVENT_TRADE_PHASES: readonly EventTradePhase[] = ['plan', 'conclusion', 'expiry-review']

function phaseRunProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const r = value as Partial<EventTradePhaseRun>
  if (typeof r.eventKey !== 'string' || r.eventKey.length === 0) return 'eventKey'
  if (r.phase === undefined || !EVENT_TRADE_PHASES.includes(r.phase)) return 'phase'
  if (!isCanonicalUtc(r.requestedAt)) return 'requestedAt'
  if (r.status !== 'requested' && r.status !== 'unavailable') return 'status'
  if (typeof r.eventName !== 'string') return 'eventName'
  return undefined
}

function migrate(database: ReturnType<typeof openSqliteDatabase>): void {
  const row = database.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const current = typeof row?.user_version === 'number' ? row.user_version : 0
  if (current > eventTradeStorePolicy.schemaVersion) throw new Error('event-trade-store-schema-newer-than-supported')
  if (current >= eventTradeStorePolicy.schemaVersion) return
  database.exec('begin immediate')
  try {
    if (current < 1) {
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
      `)
    }
    if (current < 2) {
      database.exec(`
        create table if not exists event_trade_event_works (
          event_key text not null primary key,
          handoff_id text not null,
          kind text not null,
          status text not null,
          updated_at text not null,
          payload_json text not null
        );
      `)
    }
    if (current < 3) {
      database.exec(`
        create table if not exists event_trade_phase_runs (
          event_key text not null,
          phase text not null,
          requested_at text not null,
          status text not null,
          event_name text not null,
          detail text,
          primary key (event_key, phase)
        );
      `)
    }
    database.exec(`pragma user_version = ${eventTradeStorePolicy.schemaVersion};`)
    database.exec('commit')
  } catch (error) {
    try { database.exec('rollback') } catch { /* keep first failure */ }
    throw error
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
    /** 事件工作（申猴交接接收状态）：按 eventKey 幂等，重复写只更新状态 / 快照字段。 */
    getEventWork(eventKey: string): EventWorkRecord | undefined {
      try {
        const row = database.prepare('select payload_json from event_trade_event_works where event_key = ?').get(eventKey) as { payload_json?: string } | undefined
        if (row?.payload_json === undefined) return undefined
        const parsed: unknown = JSON.parse(row.payload_json)
        return eventWorkProblem(parsed) === undefined ? parsed as EventWorkRecord : undefined
      } catch {
        return undefined
      }
    },
    upsertEventWork(work: EventWorkRecord): EventTradeWriteOutcome {
      if (eventWorkProblem(work) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert into event_trade_event_works (event_key, handoff_id, kind, status, updated_at, payload_json)
           values (?, ?, ?, ?, ?, ?)
           on conflict(event_key) do update set
             handoff_id = excluded.handoff_id,
             kind = excluded.kind,
             status = excluded.status,
             updated_at = excluded.updated_at,
             payload_json = excluded.payload_json`
        ).run(work.eventKey, work.handoffId, work.kind, work.status, work.updatedAt, JSON.stringify(work))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },
    listEventWorks(): readonly EventWorkRecord[] | undefined {
      try {
        const rows = database.prepare('select payload_json from event_trade_event_works order by event_key asc').all() as Array<{ payload_json: string }>
        const works: EventWorkRecord[] = []
        for (const row of rows) {
          const parsed: unknown = JSON.parse(row.payload_json)
          if (eventWorkProblem(parsed) !== undefined) return undefined
          works.push(parsed as EventWorkRecord)
        }
        return works
      } catch {
        return undefined
      }
    },
    getPhaseRun(eventKey: string, phase: EventTradePhase): EventTradePhaseRun | undefined {
      try {
        const row = database.prepare('select requested_at, status, event_name, detail from event_trade_phase_runs where event_key = ? and phase = ?')
          .get(eventKey, phase) as { requested_at?: string; status?: string; event_name?: string; detail?: string | null } | undefined
        if (row === undefined || row.requested_at === undefined || row.status === undefined || row.event_name === undefined) return undefined
        const run: EventTradePhaseRun = Object.freeze({
          eventKey, phase, requestedAt: row.requested_at, status: row.status as EventTradePhaseRun['status'], eventName: row.event_name,
          ...(typeof row.detail === 'string' ? { detail: row.detail } : {})
        })
        return phaseRunProblem(run) === undefined ? run : undefined
      } catch {
        return undefined
      }
    },
    /** 相位请求幂等：同 (eventKey, phase) 已存在则不覆盖；返回 inserted / existing / unavailable。 */
    recordPhaseRun(run: EventTradePhaseRun): EventTradeWriteOutcome {
      if (phaseRunProblem(run) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          'insert or ignore into event_trade_phase_runs (event_key, phase, requested_at, status, event_name, detail) values (?, ?, ?, ?, ?, ?)'
        ).run(run.eventKey, run.phase, run.requestedAt, run.status, run.eventName, run.detail ?? null)
        if (Number(result.changes) > 0) return 'inserted'
        return 'existing'
      } catch {
        return 'unavailable'
      }
    },
    listPhaseRuns(): readonly EventTradePhaseRun[] | undefined {
      try {
        const rows = database.prepare('select event_key, phase, requested_at, status, event_name, detail from event_trade_phase_runs order by event_key asc, phase asc').all() as Array<{
          event_key: string; phase: string; requested_at: string; status: string; event_name: string; detail: string | null
        }>
        const runs: EventTradePhaseRun[] = []
        for (const row of rows) {
          const run: EventTradePhaseRun = Object.freeze({
            eventKey: row.event_key, phase: row.phase as EventTradePhase, requestedAt: row.requested_at,
            status: row.status as EventTradePhaseRun['status'], eventName: row.event_name,
            ...(typeof row.detail === 'string' ? { detail: row.detail } : {})
          })
          if (phaseRunProblem(run) !== undefined) return undefined
          runs.push(run)
        }
        return runs
      } catch {
        return undefined
      }
    },
    close(): void {
      try { database.close() } catch { /* already closed */ }
    }
  }
}
