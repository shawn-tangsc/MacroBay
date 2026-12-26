/**
 * 酉鸡 · 跨资产策略师 —— market-open 自有 SQLite store（`market-open.sqlite`）。
 *
 * 唯一写入点：发布路径写 `market_open_revisions`（+ 冻结读数块 / 图表块）、监听作业写
 * 失效事件 / 求值行 / 盘中异动 / 复判；读侧只读。约定（技术契约 §3.4）：
 * - 已发布 version 不可改写：同 `(record_id, version)` 重复写 `insert or ignore` → `existing`；
 * - 失效事件按 `(record_id, version, instrument, horizon)` 至多一条（最早命中先赢）；
 * - 求值行是待核对期间的临时数据：按 condition 最新覆盖，监听作业自己清；
 * - 盘中异动按 `dedupe_key` 唯一；复判按 `(record_id, version, trigger_key, asset_scope)` 唯一；
 * - 长期保留（不删表、不藏旧行）；迁移单事务、幂等。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import type {
  ChartSeriesBlock,
  IntradayAnomaly,
  IntradayReview,
  IntradayWatchStatus,
  InvalidationCheck,
  InvalidationEvent,
  ReadingsBlock,
  RecordRevision
} from '../contracts/verdictRecord'
import {
  anomalyProblem,
  chartBlockProblem,
  checkProblem,
  intradayWatchStatusProblem,
  invalidationEventProblem,
  migrate,
  readingsBlockProblem,
  reviewProblem,
  revisionProblem
} from './marketOpenVerdictStoreSchema'
import {
  createStoreReads,
  type ReadBlockOutcome,
  type ReadRevisionsOutcome,
  type ReadRevisionOutcome,
  type ReadVersionListOutcome
} from './marketOpenVerdictStoreReads'
import { marketOpenVerdictStorePolicy } from './marketOpenVerdictStorePolicy'

export { marketOpenVerdictStorePolicy }

export type MarketOpenWriteOutcome = 'inserted' | 'existing' | 'unavailable'
export type MarketOpenReviewUpdateOutcome = 'updated' | 'missing' | 'unavailable'
export type MarketOpenListOutcome<T> = Readonly<{ state: 'available'; rows: readonly T[] }> | Readonly<{ state: 'unreadable' }>
export type MarketOpenVerdictStore = ReturnType<typeof createMarketOpenVerdictStore>

export function createMarketOpenVerdictStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec('pragma synchronous = full;')
  migrate(database)

  const {
    listRevisionsOutcomeImpl,
    versionsOfOutcome,
    readBlockOutcome,
    listInvalidationEventsOutcomeImpl,
    listInvalidationChecksOutcomeImpl,
    listIntradayAnomaliesOutcomeImpl,
    listIntradayReviewsOutcomeImpl
  } = createStoreReads(database)

  return {
    close(): void {
      try { database.close() } catch { /* 已关 */ }
    },

    /** 新版本号 = 已有最大版本 + 1（空记录从 1 起）。仅给发布路径算号，不写库。 */
    nextVersionOf(recordId: string): number {
      try {
        const row = database.prepare('select max(version) as max_version from market_open_revisions where record_id = ?')
          .get(recordId) as { max_version?: unknown } | undefined
        const max = typeof row?.max_version === 'number' ? row.max_version : 0
        return max + 1
      } catch {
        return 1
      }
    },

    appendRevision(revision: RecordRevision): MarketOpenWriteOutcome {
      if (revisionProblem(revision) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert or ignore into market_open_revisions
           (record_id, version, slot_key, scheduled_for, published_at, data_cutoff, payload_json)
           values (?, ?, ?, ?, ?, ?, ?)`
        ).run(
          revision.recordId, revision.version, revision.slotKey, revision.scheduledFor,
          revision.publishedAt, revision.dataCutoff, JSON.stringify(revision)
        )
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },

    readRevision(recordId: string, version: number): RecordRevision | undefined {
      try {
        const row = database.prepare(
          'select payload_json from market_open_revisions where record_id = ? and version = ?'
        ).get(recordId, version) as { payload_json?: unknown } | undefined
        if (typeof row?.payload_json !== 'string') return undefined
        const parsed: unknown = JSON.parse(row.payload_json)
        return revisionProblem(parsed) === undefined ? parsed as RecordRevision : undefined
      } catch {
        return undefined
      }
    },

    latestRevisionOf(recordId: string): RecordRevision | undefined {
      try {
        const row = database.prepare(
          'select payload_json from market_open_revisions where record_id = ? order by version desc limit 1'
        ).get(recordId) as { payload_json?: unknown } | undefined
        if (typeof row?.payload_json !== 'string') return undefined
        const parsed: unknown = JSON.parse(row.payload_json)
        return revisionProblem(parsed) === undefined ? parsed as RecordRevision : undefined
      } catch {
        return undefined
      }
    },

    versionsOf(recordId: string): readonly Readonly<{ version: number; slotKey: string; publishedAt: string; scheduledFor: string; manualRefresh: boolean }>[] {
      const outcome = versionsOfOutcome(recordId)
      return outcome.state === 'available' ? outcome.versions : []
    },

    /** 与 `versionsOf` 同源：三态区分「没有版本」与「读不到」（读侧 fail-closed 用）。 */
    versionsOfOutcome(recordId: string): ReadVersionListOutcome {
      return versionsOfOutcome(recordId)
    },

    /** 与 `readRevision` 同源：三态区分缺版本与读失败。 */
    readRevisionOutcome(recordId: string, version: number): ReadRevisionOutcome {
      try {
        const row = database.prepare(
          'select payload_json from market_open_revisions where record_id = ? and version = ?'
        ).get(recordId, version) as { payload_json?: unknown } | undefined
        if (row === undefined) return { state: 'missing' }
        if (typeof row.payload_json !== 'string') return { state: 'unreadable' }
        const parsed: unknown = JSON.parse(row.payload_json)
        return revisionProblem(parsed) === undefined
          ? { state: 'available', revision: parsed as RecordRevision }
          : { state: 'unreadable' }
      } catch {
        return { state: 'unreadable' }
      }
    },

    listRevisionsOutcome(input?: Readonly<{ from?: string; to?: string; recordId?: string }>): ReadRevisionsOutcome {
      return listRevisionsOutcomeImpl(input)
    },

    readReadingsBlockOutcome(recordId: string, version: number): ReadBlockOutcome<ReadingsBlock> {
      return readBlockOutcome(recordId, version, 'readings', readingsBlockProblem)
    },

    readChartSeriesBlockOutcome(recordId: string, version: number): ReadBlockOutcome<ChartSeriesBlock> {
      return readBlockOutcome(recordId, version, 'charts', chartBlockProblem)
    },

    /** 按 scheduled_for 升序；`from` 含、`to` 不含；读失败/行损坏返回 undefined（不是空集）。 */
    listRevisions(input?: Readonly<{ from?: string; to?: string; recordId?: string }>): readonly RecordRevision[] | undefined {
      const outcome = listRevisionsOutcomeImpl(input)
      return outcome.state === 'available' ? outcome.revisions : undefined
    },

    appendReadingsBlock(recordId: string, version: number, block: ReadingsBlock): MarketOpenWriteOutcome {
      return appendBlock(recordId, version, 'readings', block, readingsBlockProblem)
    },

    appendChartSeriesBlock(recordId: string, version: number, block: ChartSeriesBlock): MarketOpenWriteOutcome {
      return appendBlock(recordId, version, 'charts', block, chartBlockProblem)
    },

    readReadingsBlock(recordId: string, version: number): ReadingsBlock | undefined {
      return readBlock(recordId, version, 'readings', readingsBlockProblem)
    },

    readChartSeriesBlock(recordId: string, version: number): ChartSeriesBlock | undefined {
      return readBlock(recordId, version, 'charts', chartBlockProblem)
    },

    appendInvalidationEvent(event: InvalidationEvent): MarketOpenWriteOutcome {
      if (invalidationEventProblem(event) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert or ignore into market_open_invalidation_events
           (record_id, version, instrument, horizon, condition_index, payload_json) values (?, ?, ?, ?, ?, ?)`
        ).run(event.recordId, event.version, event.instrument, event.horizon, event.conditionIndex, JSON.stringify(event))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },

    listInvalidationEventsOutcome(recordId: string, version: number): MarketOpenListOutcome<InvalidationEvent> {
      return listInvalidationEventsOutcomeImpl(recordId, version)
    },

    /** 兼容便捷读：读不到时抛具名错，绝不回成空数组；生产读口用 `listInvalidationEventsOutcome` 三态。 */
    listInvalidationEvents(recordId: string, version: number): readonly InvalidationEvent[] {
      const outcome = listInvalidationEventsOutcomeImpl(recordId, version)
      if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
      return outcome.rows
    },

    recordInvalidationCheck(check: InvalidationCheck): 'recorded' | 'unavailable' {
      if (checkProblem(check) !== undefined) return 'unavailable'
      try {
        database.prepare(
          `insert into market_open_invalidation_checks
           (record_id, version, instrument, horizon, condition_index, checked_at, payload_json)
           values (?, ?, ?, ?, ?, ?, ?)
           on conflict(record_id, version, instrument, horizon, condition_index) do update set
             checked_at = excluded.checked_at,
             payload_json = excluded.payload_json`
        ).run(check.recordId, check.version, check.instrument, check.horizon, check.conditionIndex, check.checkedAt, JSON.stringify(check))
        return 'recorded'
      } catch {
        return 'unavailable'
      }
    },

    listInvalidationChecksOutcome(recordId: string, version: number): MarketOpenListOutcome<InvalidationCheck> {
      return listInvalidationChecksOutcomeImpl(recordId, version)
    },

    listInvalidationChecks(recordId: string, version: number): readonly InvalidationCheck[] {
      const outcome = listInvalidationChecksOutcomeImpl(recordId, version)
      if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
      return outcome.rows
    },

    /** 监听作业自己清：条件命中后按单条清，窗口结束/到期后按版本清。 */
    clearInvalidationChecks(recordId: string, version: number, condition?: Readonly<{ instrument: string; horizon: string; conditionIndex: number }>): void {
      try {
        if (condition === undefined) {
          database.prepare('delete from market_open_invalidation_checks where record_id = ? and version = ?').run(recordId, version)
          return
        }
        database.prepare(
          'delete from market_open_invalidation_checks where record_id = ? and version = ? and instrument = ? and horizon = ? and condition_index = ?'
        ).run(recordId, version, condition.instrument, condition.horizon, condition.conditionIndex)
      } catch { /* 清理失败不影响判定结论 */ }
    },

    appendIntradayAnomaly(anomaly: IntradayAnomaly): MarketOpenWriteOutcome {
      if (anomalyProblem(anomaly) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert or ignore into market_open_intraday_anomalies
           (anomaly_id, record_id, version, rule_id, rule_version, asset, trigger_key, dedupe_key, created_at, review_id, payload_json)
           values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          anomaly.anomalyId, anomaly.recordId, anomaly.version, anomaly.ruleId, anomaly.ruleVersion,
          anomaly.asset, anomaly.triggerKey, anomaly.dedupeKey, anomaly.createdAt,
          anomaly.reviewId ?? null, JSON.stringify(anomaly)
        )
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },

    listIntradayAnomaliesOutcome(recordId: string, version: number): MarketOpenListOutcome<IntradayAnomaly> {
      return listIntradayAnomaliesOutcomeImpl(recordId, version)
    },

    listIntradayAnomalies(recordId: string, version: number): readonly IntradayAnomaly[] {
      const outcome = listIntradayAnomaliesOutcomeImpl(recordId, version)
      if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
      return outcome.rows
    },

    appendIntradayReview(review: IntradayReview): MarketOpenWriteOutcome {
      if (reviewProblem(review) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert or ignore into market_open_intraday_reviews
           (review_id, record_id, version, trigger_key, asset_scope, created_at, payload_json)
           values (?, ?, ?, ?, ?, ?, ?)`
        ).run(review.reviewId, review.recordId, review.version, review.triggerKey, review.assetScope, review.createdAt, JSON.stringify(review))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },

    updateIntradayReview(
      reviewId: string,
      patch: Readonly<Partial<Pick<IntradayReview, 'status' | 'output' | 'failureCode' | 'completedAt' | 'analysisRunId' | 'anomalyIds' | 'dataCutoff'>>>
    ): MarketOpenReviewUpdateOutcome {
      try {
        const row = database.prepare('select payload_json from market_open_intraday_reviews where review_id = ?')
          .get(reviewId) as { payload_json?: unknown } | undefined
        if (typeof row?.payload_json !== 'string') return 'missing'
        const current = JSON.parse(row.payload_json) as IntradayReview
        if (reviewProblem(current) !== undefined) return 'unavailable'
        const next: IntradayReview = { ...current, ...patch }
        if (reviewProblem(next) !== undefined) return 'unavailable'
        database.prepare('update market_open_intraday_reviews set payload_json = ? where review_id = ?')
          .run(JSON.stringify(next), reviewId)
        return 'updated'
      } catch {
        return 'unavailable'
      }
    },

    listIntradayReviewsOutcome(recordId: string, version: number): MarketOpenListOutcome<IntradayReview> {
      return listIntradayReviewsOutcomeImpl(recordId, version)
    },

    listIntradayReviews(recordId: string, version: number): readonly IntradayReview[] {
      const outcome = listIntradayReviewsOutcomeImpl(recordId, version)
      if (outcome.state === 'unreadable') throw new Error('market-open-store-read-failed')
      return outcome.rows
    },

    /** 监听作业写「这一版最近一次异动检查」：什么时候查过、哪类没查（按 `{recordId, version}` 覆盖最新）。 */
    saveIntradayWatchStatus(status: IntradayWatchStatus): MarketOpenWriteOutcome {
      if (intradayWatchStatusProblem(status) !== undefined) return 'unavailable'
      try {
        const result = database.prepare(
          `insert into market_open_intraday_watch_status (record_id, version, checked_at, payload_json)
           values (?, ?, ?, ?)
           on conflict(record_id, version) do update set
             checked_at = excluded.checked_at, payload_json = excluded.payload_json`
        ).run(status.recordId, status.version, status.checkedAt, JSON.stringify(status))
        return Number(result.changes) > 0 ? 'inserted' : 'existing'
      } catch {
        return 'unavailable'
      }
    },

    readIntradayWatchStatusOutcome(recordId: string, version: number):
      | { state: 'available'; status: IntradayWatchStatus }
      | { state: 'missing' }
      | { state: 'unreadable' } {
      try {
        const row = database.prepare(
          'select payload_json from market_open_intraday_watch_status where record_id = ? and version = ?'
        ).get(recordId, version) as { payload_json?: unknown } | undefined
        if (row === undefined) return { state: 'missing' }
        if (typeof row.payload_json !== 'string') return { state: 'unreadable' }
        const parsed: unknown = JSON.parse(row.payload_json)
        return intradayWatchStatusProblem(parsed) === undefined
          ? { state: 'available', status: parsed as IntradayWatchStatus }
          : { state: 'unreadable' }
      } catch {
        return { state: 'unreadable' }
      }
    },

    /** 把异动事实挂到复判条目上（同拍多条异动合并进一次复判）。 */
    attachAnomaliesToReview(anomalyIds: readonly string[], reviewId: string): void {
      for (const anomalyId of anomalyIds) {
        try {
          const row = database.prepare('select payload_json from market_open_intraday_anomalies where anomaly_id = ?')
            .get(anomalyId) as { payload_json?: unknown } | undefined
          if (typeof row?.payload_json !== 'string') continue
          const anomaly = JSON.parse(row.payload_json) as IntradayAnomaly
          const next: IntradayAnomaly = { ...anomaly, reviewId }
          database.prepare('update market_open_intraday_anomalies set review_id = ?, payload_json = ? where anomaly_id = ?')
            .run(reviewId, JSON.stringify(next), anomalyId)
        } catch { /* 单条挂接失败不吞掉其他条 */ }
      }
    }
  }

  function appendBlock(
    recordId: string,
    version: number,
    kind: 'readings' | 'charts',
    block: unknown,
    check: (value: unknown) => string | undefined
  ): MarketOpenWriteOutcome {
    if (check(block) !== undefined || !Number.isInteger(version) || version < 1) return 'unavailable'
    try {
      const result = database.prepare(
        'insert or ignore into market_open_revision_blocks (record_id, version, kind, payload_json) values (?, ?, ?, ?)'
      ).run(recordId, version, kind, JSON.stringify(block))
      return Number(result.changes) > 0 ? 'inserted' : 'existing'
    } catch {
      return 'unavailable'
    }
  }

  function readBlock<T>(
    recordId: string,
    version: number,
    kind: 'readings' | 'charts',
    check: (value: unknown) => string | undefined
  ): T | undefined {
    try {
      const row = database.prepare(
        'select payload_json from market_open_revision_blocks where record_id = ? and version = ? and kind = ?'
      ).get(recordId, version, kind) as { payload_json?: unknown } | undefined
      if (typeof row?.payload_json !== 'string') return undefined
      const parsed: unknown = JSON.parse(row.payload_json)
      return check(parsed) === undefined ? parsed as T : undefined
    } catch {
      return undefined
    }
  }
}
