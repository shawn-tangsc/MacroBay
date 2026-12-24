/**
 * 事件交易 · SQLite store（`event-trade.sqlite`）：已发布判断版本与到期核对，append-only。
 *
 * 唯一写入点：发布路径写 event_trade_revisions；到期作业写 event_trade_reviews。
 * 已发布 revision / 已落 review 不改写；同键重复写幂等（不产生第二行、不改内容）。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  EventTradeExecutionBlock,
  EventTradeRevision,
  EventTradeReviewRecord
} from '../contracts/eventTradeRecords'
import { EXECUTION_BLOCK_REASONS } from '../contracts/eventTradeRecords'
import type { EventTradeEventKeyAlias, EventWorkRecord, EventWorkStatus } from '../contracts/monkeyHandoff'
import type { EventTradePhase, EventTradePhaseRun } from '../contracts/eventTradePhases'
import { PRICE_FAILURE_REASONS } from '@capabilities/shared-contracts'
import { createEventTradePlanStore } from './eventTradePlanStore'

export const eventTradeStorePolicy = Object.freeze({
  fileName: 'event-trade.sqlite',
  /** v2：新增 `event_trade_event_works`（申猴交接接收后的事件工作状态，按 eventKey 幂等）。 */
  /** v3：新增 `event_trade_phase_runs`（plan / conclusion / expiry-review 相位请求幂等记录）。 */
  /** v4：新增 `event_trade_event_key_aliases`（跨源同题别名）与 `event_trade_execution_blocks`（判断要做执行不了）。 */
  /** v5：新增 `event_trade_plans`（预案最新版，按 eventKey 覆盖；同一事件可持续刷新）。 */
  schemaVersion: 5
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

const EVENT_WORK_RELATED_REJECTIONS = [
  'release-key-invalid', 'release-read-unavailable', 'release-not-found', 'release-not-eligible'
] as const

function eventWorkProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const w = value as Partial<EventWorkRecord>
  if (typeof w.eventKey !== 'string' || !(w.eventKey.startsWith('monkey:') || w.eventKey.startsWith('bull:'))) return 'eventKey'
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
  if (w.mergedInto !== undefined && (typeof w.mergedInto !== 'string' || w.mergedInto.length === 0)) return 'mergedInto'
  if (w.relatedReleaseRejected !== undefined && !(EVENT_WORK_RELATED_REJECTIONS as readonly string[]).includes(w.relatedReleaseRejected)) return 'relatedReleaseRejected'
  if (w.aliasKeys !== undefined && (!Array.isArray(w.aliasKeys) || !w.aliasKeys.every((key) => typeof key === 'string'))) return 'aliasKeys'
  return undefined
}

function aliasProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const a = value as Partial<EventTradeEventKeyAlias>
  if (typeof a.aliasKey !== 'string' || !a.aliasKey.startsWith('monkey:')) return 'aliasKey'
  if (typeof a.canonicalEventKey !== 'string' || !a.canonicalEventKey.startsWith('bull:')) return 'canonicalEventKey'
  if (typeof a.handoffId !== 'string' || a.handoffId.length === 0) return 'handoffId'
  if (typeof a.releaseKey !== 'string' || a.releaseKey.length === 0) return 'releaseKey'
  if (!isCanonicalUtc(a.createdAt)) return 'createdAt'
  if (a.source !== 'intelligence-handoff') return 'source'
  return undefined
}

function executionBlockProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const b = value as Partial<EventTradeExecutionBlock>
  if (typeof b.blockId !== 'string' || b.blockId.length === 0) return 'blockId'
  if (typeof b.eventKey !== 'string' || b.eventKey.length === 0) return 'eventKey'
  if (typeof b.recordId !== 'string' || b.recordId.length === 0) return 'recordId'
  if (typeof b.instrument !== 'string' || b.instrument.length === 0) return 'instrument'
  if (b.phase !== 'conclusion' && b.phase !== 'wait-trigger') return 'phase'
  if (typeof b.attemptKey !== 'string' || b.attemptKey.length === 0) return 'attemptKey'
  if (typeof b.plannedVersion !== 'number' || !Number.isInteger(b.plannedVersion) || b.plannedVersion < 1) return 'plannedVersion'
  if (b.verdict !== 'act') return 'verdict'
  if (!isCanonicalUtc(b.judgedAt) || !isCanonicalUtc(b.publishedAt) || !isCanonicalUtc(b.dataCutoff) || !isCanonicalUtc(b.createdAt)) return 'timestamps'
  if (typeof b.runId !== 'string' || b.runId.length === 0) return 'runId'
  if (b.snapshot === undefined || typeof b.snapshot !== 'object') return 'snapshot'
  if (b.plannedCall === undefined || b.plannedCall === null || typeof b.plannedCall !== 'object') return 'plannedCall'
  if (!Array.isArray(b.reasons) || b.reasons.length === 0) return 'reasons'
  if (!b.reasons.every((reason) => (EXECUTION_BLOCK_REASONS as readonly string[]).includes(reason))) return 'reasons'
  if (b.priceReason !== undefined && !(PRICE_FAILURE_REASONS as readonly string[]).includes(b.priceReason)) return 'priceReason'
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
    if (current < 4) {
      database.exec(`
        create table if not exists event_trade_event_key_aliases (
          alias_key text not null primary key,
          canonical_event_key text not null,
          handoff_id text not null,
          release_key text not null,
          created_at text not null,
          source text not null
        );
        create table if not exists event_trade_execution_blocks (
          record_id text not null,
          phase text not null,
          attempt_key text not null,
          block_id text not null,
          created_at text not null,
          payload_json text not null,
          primary key (record_id, phase, attempt_key)
        );
      `)
    }
    if (current < 5) {
      database.exec(`
        create table if not exists event_trade_plans (
          event_key text not null primary key,
          version integer not null,
          generated_at text not null,
          payload_json text not null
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
    ...createEventTradePlanStore(database),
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
    /** 预案请求：同一 eventKey 的 plan 相位可反复请求，记录最近一次请求时刻（按 eventKey 覆盖）。 */
    upsertPhaseRun(run: EventTradePhaseRun): EventTradeWriteOutcome {
      if (phaseRunProblem(run) !== undefined) return 'unavailable'
      try {
        database.prepare(
          `insert into event_trade_phase_runs (event_key, phase, requested_at, status, event_name, detail)
           values (?, ?, ?, ?, ?, ?)
           on conflict(event_key, phase) do update set
             requested_at = excluded.requested_at,
             status = excluded.status,
             event_name = excluded.event_name,
             detail = excluded.detail`
        ).run(run.eventKey, run.phase, run.requestedAt, run.status, run.eventName, run.detail ?? null)
        return 'inserted'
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
    /** 跨源同题别名：`monkey:<handoffId>` → `bull:<releaseKey>`。 */
    getEventKeyAlias(aliasKey: string): EventTradeEventKeyAlias | undefined {
      try {
        const row = database.prepare(
          'select alias_key, canonical_event_key, handoff_id, release_key, created_at, source from event_trade_event_key_aliases where alias_key = ?'
        ).get(aliasKey) as { alias_key?: string; canonical_event_key?: string; handoff_id?: string; release_key?: string; created_at?: string; source?: string } | undefined
        if (row?.alias_key === undefined || row.canonical_event_key === undefined || row.handoff_id === undefined
          || row.release_key === undefined || row.created_at === undefined || row.source === undefined) return undefined
        const alias = Object.freeze({
          aliasKey: row.alias_key,
          canonicalEventKey: row.canonical_event_key,
          handoffId: row.handoff_id,
          releaseKey: row.release_key,
          createdAt: row.created_at,
          source: row.source as EventTradeEventKeyAlias['source']
        })
        return aliasProblem(alias) === undefined ? alias : undefined
      } catch {
        return undefined
      }
    },
    /** 别名永久、首写生效：同一 aliasKey 重复写返回 existing（不改指向）。 */
    upsertEventKeyAlias(alias: EventTradeEventKeyAlias): EventTradeWriteOutcome {
      if (aliasProblem(alias) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          'insert or ignore into event_trade_event_key_aliases (alias_key, canonical_event_key, handoff_id, release_key, created_at, source) values (?, ?, ?, ?, ?, ?)'
        ).run(alias.aliasKey, alias.canonicalEventKey, alias.handoffId, alias.releaseKey, alias.createdAt, alias.source)
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },
    listEventKeyAliases(): readonly EventTradeEventKeyAlias[] | undefined {
      try {
        const rows = database.prepare(
          'select alias_key, canonical_event_key, handoff_id, release_key, created_at, source from event_trade_event_key_aliases order by alias_key asc'
        ).all() as Array<{ alias_key: string; canonical_event_key: string; handoff_id: string; release_key: string; created_at: string; source: string }>
        const aliases: EventTradeEventKeyAlias[] = []
        for (const row of rows) {
          const alias: EventTradeEventKeyAlias = Object.freeze({
            aliasKey: row.alias_key,
            canonicalEventKey: row.canonical_event_key,
            handoffId: row.handoff_id,
            releaseKey: row.release_key,
            createdAt: row.created_at,
            source: row.source as EventTradeEventKeyAlias['source']
          })
          if (aliasProblem(alias) !== undefined) return undefined
          aliases.push(alias)
        }
        return aliases
      } catch {
        return undefined
      }
    },
    /** 「判断要做、执行不了」append-only：唯一键 `(recordId, phase, attemptKey)`，重复写幂等。 */
    appendExecutionBlock(block: EventTradeExecutionBlock): EventTradeWriteOutcome {
      if (executionBlockProblem(block) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert or ignore into event_trade_execution_blocks (record_id, phase, attempt_key, block_id, created_at, payload_json)
           values (?, ?, ?, ?, ?, ?)`
        ).run(block.recordId, block.phase, block.attemptKey, block.blockId, block.createdAt, JSON.stringify(block))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },
    readExecutionBlocks(): readonly EventTradeExecutionBlock[] | undefined {
      try {
        const rows = database.prepare(
          'select payload_json from event_trade_execution_blocks order by created_at asc, record_id asc'
        ).all() as Array<{ payload_json: string }>
        const blocks: EventTradeExecutionBlock[] = []
        for (const row of rows) {
          const parsed: unknown = JSON.parse(row.payload_json)
          if (executionBlockProblem(parsed) !== undefined) return undefined
          blocks.push(parsed as EventTradeExecutionBlock)
        }
        return blocks
      } catch {
        return undefined
      }
    },
    close(): void {
      try { database.close() } catch { /* already closed */ }
    }
  }
}
