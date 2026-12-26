/**
 * 酉鸡判断记录 store 的只读查询实现（从 marketOpenVerdictStore 抽出，行为不变）。
 */
import type { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  IntradayAnomaly,
  IntradayReview,
  InvalidationCheck,
  InvalidationEvent,
  RecordRevision
} from '../contracts/verdictRecord'
import type { MarketOpenListOutcome } from './marketOpenVerdictStore'
import {
  anomalyProblem,
  checkProblem,
  invalidationEventProblem,
  parseRows,
  reviewProblem,
  revisionProblem
} from './marketOpenVerdictStoreSchema'

type Database = ReturnType<typeof openSqliteDatabase>

export type ReadRevisionOutcome =
  | { state: 'available'; revision: RecordRevision }
  | { state: 'missing' }
  | { state: 'unreadable' }
export type ReadRevisionsOutcome =
  | { state: 'available'; revisions: readonly RecordRevision[] }
  | { state: 'unreadable' }
export type ReadBlockOutcome<T> =
  | { state: 'available'; block: T }
  | { state: 'missing' }
  | { state: 'unreadable' }
export type ReadVersionListOutcome =
  | { state: 'available'; versions: readonly Readonly<{ version: number; slotKey: string; publishedAt: string; scheduledFor: string; manualRefresh: boolean }>[] }
  | { state: 'unreadable' }

export function createStoreReads(database: Database) {
  function listRevisionsOutcomeImpl(input?: Readonly<{ from?: string; to?: string; recordId?: string }>): ReadRevisionsOutcome {
    try {
      const clauses: string[] = []
      const params: string[] = []
      if (input?.recordId !== undefined) { clauses.push('record_id = ?'); params.push(input.recordId) }
      if (input?.from !== undefined) { clauses.push('scheduled_for >= ?'); params.push(input.from) }
      if (input?.to !== undefined) { clauses.push('scheduled_for < ?'); params.push(input.to) }
      const where = clauses.length === 0 ? '' : ` where ${clauses.join(' and ')}`
      const rows = database.prepare(
        `select payload_json from market_open_revisions${where} order by scheduled_for asc, record_id asc, version asc`
      ).all(...params)
      const parsed = parseRows<RecordRevision>(rows, revisionProblem)
      return parsed === undefined ? { state: 'unreadable' } : { state: 'available', revisions: parsed }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function versionsOfOutcome(recordId: string): ReadVersionListOutcome {
    try {
      const rows = database.prepare(
        'select payload_json from market_open_revisions where record_id = ? order by version asc'
      ).all(recordId) as Array<{ payload_json?: unknown }>
      const versions: Array<Readonly<{ version: number; slotKey: string; publishedAt: string; scheduledFor: string; manualRefresh: boolean }>> = []
      for (const row of rows) {
        if (typeof row.payload_json !== 'string') return { state: 'unreadable' }
        const parsed: unknown = JSON.parse(row.payload_json)
        if (revisionProblem(parsed) !== undefined) return { state: 'unreadable' }
        const revision = parsed as RecordRevision
        versions.push({
          version: revision.version,
          slotKey: revision.slotKey,
          publishedAt: revision.publishedAt,
          scheduledFor: revision.scheduledFor,
          manualRefresh: revision.manualRefresh === true
        })
      }
      return { state: 'available', versions }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function readBlockOutcome<T>(
    recordId: string,
    version: number,
    kind: 'readings' | 'charts',
    check: (value: unknown) => string | undefined
  ): ReadBlockOutcome<T> {
    try {
      const row = database.prepare(
        'select payload_json from market_open_revision_blocks where record_id = ? and version = ? and kind = ?'
      ).get(recordId, version, kind) as { payload_json?: unknown } | undefined
      if (row === undefined) return { state: 'missing' }
      if (typeof row.payload_json !== 'string') return { state: 'unreadable' }
      const parsed: unknown = JSON.parse(row.payload_json)
      return check(parsed) === undefined ? { state: 'available', block: parsed as T } : { state: 'unreadable' }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function listInvalidationEventsOutcomeImpl(recordId: string, version: number): MarketOpenListOutcome<InvalidationEvent> {
    try {
      const rows = database.prepare(
        'select payload_json from market_open_invalidation_events where record_id = ? and version = ? order by instrument asc, horizon asc'
      ).all(recordId, version)
      const parsed = parseRows<InvalidationEvent>(rows, invalidationEventProblem)
      return parsed === undefined ? { state: 'unreadable' } : { state: 'available', rows: parsed }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function listInvalidationChecksOutcomeImpl(recordId: string, version: number): MarketOpenListOutcome<InvalidationCheck> {
    try {
      const rows = database.prepare(
        'select payload_json from market_open_invalidation_checks where record_id = ? and version = ? order by instrument asc, horizon asc, condition_index asc'
      ).all(recordId, version)
      const parsed = parseRows<InvalidationCheck>(rows, checkProblem)
      return parsed === undefined ? { state: 'unreadable' } : { state: 'available', rows: parsed }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function listIntradayAnomaliesOutcomeImpl(recordId: string, version: number): MarketOpenListOutcome<IntradayAnomaly> {
    try {
      const rows = database.prepare(
        'select payload_json from market_open_intraday_anomalies where record_id = ? and version = ? order by created_at asc, anomaly_id asc'
      ).all(recordId, version)
      const parsed = parseRows<IntradayAnomaly>(rows, anomalyProblem)
      return parsed === undefined ? { state: 'unreadable' } : { state: 'available', rows: parsed }
    } catch {
      return { state: 'unreadable' }
    }
  }

  function listIntradayReviewsOutcomeImpl(recordId: string, version: number): MarketOpenListOutcome<IntradayReview> {
    try {
      const rows = database.prepare(
        'select payload_json from market_open_intraday_reviews where record_id = ? and version = ? order by created_at asc, review_id asc'
      ).all(recordId, version)
      const parsed = parseRows<IntradayReview>(rows, reviewProblem)
      return parsed === undefined ? { state: 'unreadable' } : { state: 'available', rows: parsed }
    } catch {
      return { state: 'unreadable' }
    }
  }

  return {
    listRevisionsOutcomeImpl,
    versionsOfOutcome,
    readBlockOutcome,
    listInvalidationEventsOutcomeImpl,
    listInvalidationChecksOutcomeImpl,
    listIntradayAnomaliesOutcomeImpl,
    listIntradayReviewsOutcomeImpl
  }
}
