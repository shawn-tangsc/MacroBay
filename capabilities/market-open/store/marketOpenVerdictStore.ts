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
import { INTRADAY_CHECK_CATEGORIES } from '../contracts/verdictRecord'

export const marketOpenVerdictStorePolicy = Object.freeze({
  fileName: 'market-open.sqlite',
  schemaVersion: 2
})

export type MarketOpenWriteOutcome = 'inserted' | 'existing' | 'unavailable'
export type MarketOpenReviewUpdateOutcome = 'updated' | 'missing' | 'unavailable'
export type MarketOpenListOutcome<T> = Readonly<{ state: 'available'; rows: readonly T[] }> | Readonly<{ state: 'unreadable' }>
export type MarketOpenVerdictStore = ReturnType<typeof createMarketOpenVerdictStore>

const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
function isCanonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UTC.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function revisionProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const r = value as Partial<RecordRevision>
  if (!isNonEmptyString(r.recordId)) return 'recordId'
  if (!isNonEmptyString(r.slotKey)) return 'slotKey'
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return 'version'
  if (!isCanonicalUtc(r.publishedAt) || !isCanonicalUtc(r.scheduledFor) || !isCanonicalUtc(r.dataCutoff)) return 'timestamps'
  if (!isNonEmptyString(r.runId)) return 'runId'
  if (r.snapshot === undefined || typeof r.snapshot !== 'object'
    || !isNonEmptyString(r.snapshot.id) || !isNonEmptyString(r.snapshot.sha256)) return 'snapshot'
  if (!Array.isArray(r.instruments) || r.instruments.length === 0) return 'instruments'
  for (const instrument of r.instruments) {
    if (instrument === null || typeof instrument !== 'object') return 'instrument'
    if (instrument.instrument !== 'btc' && instrument.instrument !== 'eth') return 'instrument'
    if (instrument.priceBasis === undefined || typeof instrument.priceBasis !== 'object') return 'priceBasis'
    if (!Array.isArray(instrument.horizons) || instrument.horizons.length === 0) return 'horizons'
    // 缺核心价的 no-call 标的按「缺价不给 start-price」省略该字段（不补 0）；其余标的仍必须有有限起点价。
    if (instrument.startPrice === undefined) {
      const horizons = instrument.horizons as readonly { noCallReason?: { by?: string; codes?: readonly string[] } | null }[]
      const priceUnavailable = horizons.some((horizon) =>
        horizon.noCallReason?.by === 'code' && (horizon.noCallReason.codes ?? []).includes('price-unavailable'))
      if (!priceUnavailable) return 'startPrice'
    } else if (typeof instrument.startPrice !== 'number' || !Number.isFinite(instrument.startPrice)) {
      return 'startPrice'
    }
  }
  return undefined
}

function readingsBlockProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const b = value as Partial<ReadingsBlock>
  if (b.schemaVersion !== 1) return 'schemaVersion'
  if (!isCanonicalUtc(b.asOf)) return 'asOf'
  if (!Array.isArray(b.domains)) return 'domains'
  if (b.facts !== undefined) {
    if (!Array.isArray(b.facts)) return 'facts'
    for (const entry of b.facts) {
      if (entry === null || typeof entry !== 'object') return 'facts'
      const s = entry as unknown as Record<string, unknown>
      if (!isNonEmptyString(s.factRef) || !isNonEmptyString(s.metric) || !isNonEmptyString(s.subject)
        || !isNonEmptyString(s.sourceId) || !isNonEmptyString(s.group)) return 'facts'
    }
  }
  return undefined
}

function chartBlockProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const b = value as Partial<ChartSeriesBlock>
  if (b.schemaVersion !== 1) return 'schemaVersion'
  if (!isCanonicalUtc(b.asOf)) return 'asOf'
  if (!Array.isArray(b.series)) return 'series'
  return undefined
}

function invalidationEventProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const e = value as Partial<InvalidationEvent>
  if (!isNonEmptyString(e.recordId)) return 'recordId'
  if (typeof e.version !== 'number' || !Number.isInteger(e.version) || e.version < 1) return 'version'
  if (e.instrument !== 'btc' && e.instrument !== 'eth') return 'instrument'
  if (e.horizon !== '24h') return 'horizon'
  if (typeof e.conditionIndex !== 'number' || !Number.isInteger(e.conditionIndex) || e.conditionIndex < 0) return 'conditionIndex'
  if (!isCanonicalUtc(e.triggeredAt) || !isCanonicalUtc(e.observedAt)) return 'timestamps'
  if (e.confirmation !== 'quote' && e.confirmation !== '1h-close' && e.confirmation !== 'utc-day-close' && e.confirmation !== 'reading') return 'confirmation'
  if (typeof e.observedValue !== 'number' || !Number.isFinite(e.observedValue)) return 'observedValue'
  if (!isNonEmptyString(e.sourceId)) return 'sourceId'
  return undefined
}

function checkProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const c = value as Partial<InvalidationCheck>
  if (!isNonEmptyString(c.recordId)) return 'recordId'
  if (typeof c.version !== 'number' || !Number.isInteger(c.version) || c.version < 1) return 'version'
  if (c.instrument !== 'btc' && c.instrument !== 'eth') return 'instrument'
  if (c.horizon !== '24h') return 'horizon'
  if (typeof c.conditionIndex !== 'number' || !Number.isInteger(c.conditionIndex) || c.conditionIndex < 0) return 'conditionIndex'
  if (c.state !== 'met' && c.state !== 'not-met' && c.state !== 'undetermined') return 'state'
  if (!isCanonicalUtc(c.checkedAt)) return 'checkedAt'
  return undefined
}

function intradayWatchStatusProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const s = value as Partial<IntradayWatchStatus>
  if (!isNonEmptyString(s.recordId)) return 'recordId'
  if (typeof s.version !== 'number' || !Number.isInteger(s.version) || s.version < 1) return 'version'
  if (!isCanonicalUtc(s.checkedAt)) return 'checkedAt'
  if (!Array.isArray(s.uncheckedCategories)) return 'uncheckedCategories'
  const allowed: readonly string[] = INTRADAY_CHECK_CATEGORIES
  if (!s.uncheckedCategories.every((category) => typeof category === 'string' && allowed.includes(category))) {
    return 'uncheckedCategories'
  }
  return undefined
}

function anomalyProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const a = value as Partial<IntradayAnomaly>
  if (!isNonEmptyString(a.anomalyId)) return 'anomalyId'
  if (!isNonEmptyString(a.recordId)) return 'recordId'
  if (typeof a.version !== 'number' || !Number.isInteger(a.version) || a.version < 1) return 'version'
  if (!isNonEmptyString(a.ruleId) || !isNonEmptyString(a.ruleVersion)) return 'rule'
  if (a.asset !== 'btc' && a.asset !== 'eth' && a.asset !== 'market') return 'asset'
  if (!isNonEmptyString(a.triggerKey) || !isNonEmptyString(a.dedupeKey)) return 'keys'
  if (!isCanonicalUtc(a.createdAt)) return 'createdAt'
  return undefined
}

function reviewProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const r = value as Partial<IntradayReview>
  if (!isNonEmptyString(r.reviewId)) return 'reviewId'
  if (!isNonEmptyString(r.recordId)) return 'recordId'
  if (typeof r.version !== 'number' || !Number.isInteger(r.version) || r.version < 1) return 'version'
  if (!isNonEmptyString(r.triggerKey)) return 'triggerKey'
  if (r.assetScope !== 'btc' && r.assetScope !== 'eth' && r.assetScope !== 'market') return 'assetScope'
  if (r.status !== 'pending' && r.status !== 'running' && r.status !== 'succeeded' && r.status !== 'failed') return 'status'
  if (!isCanonicalUtc(r.createdAt)) return 'createdAt'
  if (!Array.isArray(r.anomalyIds)) return 'anomalyIds'
  return undefined
}

function migrate(database: ReturnType<typeof openSqliteDatabase>): void {
  const row = database.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const current = typeof row?.user_version === 'number' ? row.user_version : 0
  if (current > marketOpenVerdictStorePolicy.schemaVersion) throw new Error('market-open-store-schema-newer-than-supported')
  if (current >= marketOpenVerdictStorePolicy.schemaVersion) return
  database.exec('begin immediate')
  try {
    if (current < 1) {
      database.exec(`
        create table if not exists market_open_revisions (
          record_id text not null,
          version integer not null,
          slot_key text not null,
          scheduled_for text not null,
          published_at text not null,
          data_cutoff text not null,
          payload_json text not null,
          primary key (record_id, version)
        );
        create table if not exists market_open_revision_blocks (
          record_id text not null,
          version integer not null,
          kind text not null,
          payload_json text not null,
          primary key (record_id, version, kind)
        );
        create table if not exists market_open_invalidation_events (
          record_id text not null,
          version integer not null,
          instrument text not null,
          horizon text not null,
          condition_index integer not null,
          payload_json text not null,
          primary key (record_id, version, instrument, horizon, condition_index)
        );
        create unique index if not exists market_open_invalidation_one_per_verdict
          on market_open_invalidation_events (record_id, version, instrument, horizon);
        create table if not exists market_open_invalidation_checks (
          record_id text not null,
          version integer not null,
          instrument text not null,
          horizon text not null,
          condition_index integer not null,
          checked_at text not null,
          payload_json text not null,
          primary key (record_id, version, instrument, horizon, condition_index)
        );
        create table if not exists market_open_intraday_anomalies (
          anomaly_id text not null primary key,
          record_id text not null,
          version integer not null,
          rule_id text not null,
          rule_version text not null,
          asset text not null,
          trigger_key text not null,
          dedupe_key text not null unique,
          created_at text not null,
          review_id text,
          payload_json text not null
        );
        create table if not exists market_open_intraday_reviews (
          review_id text not null primary key,
          record_id text not null,
          version integer not null,
          trigger_key text not null,
          asset_scope text not null,
          created_at text not null,
          payload_json text not null
        );
        create unique index if not exists market_open_intraday_review_per_trigger
          on market_open_intraday_reviews (record_id, version, trigger_key, asset_scope);
      `)
    }
    if (current < 2) {
      database.exec(`
        create table if not exists market_open_intraday_watch_status (
          record_id text not null,
          version integer not null,
          checked_at text not null,
          payload_json text not null,
          primary key (record_id, version)
        );
      `)
    }
    database.exec(`pragma user_version = ${marketOpenVerdictStorePolicy.schemaVersion}`)
    database.exec('commit')
  } catch (error) {
    try { database.exec('rollback') } catch { /* 回滚失败让原错误抛出去 */ }
    throw error
  }
}

function parseRows<TPayload>(rows: unknown, check: (value: unknown) => string | undefined): TPayload[] | undefined {
  if (!Array.isArray(rows)) return undefined
  const out: TPayload[] = []
  for (const row of rows) {
    const raw = (row as { payload_json?: unknown }).payload_json
    if (typeof raw !== 'string') return undefined
    let parsed: unknown
    try { parsed = JSON.parse(raw) } catch { return undefined }
    if (check(parsed) !== undefined) return undefined
    out.push(parsed as TPayload)
  }
  return out
}

export function createMarketOpenVerdictStore(filePath: string) {
  mkdirSync(dirname(filePath), { recursive: true })
  const database = openSqliteDatabase(filePath)
  database.exec('pragma synchronous = full;')
  migrate(database)

  type ReadRevisionOutcome =
    | { state: 'available'; revision: RecordRevision }
    | { state: 'missing' }
    | { state: 'unreadable' }
  type ReadRevisionsOutcome =
    | { state: 'available'; revisions: readonly RecordRevision[] }
    | { state: 'unreadable' }
  type ReadBlockOutcome<T> =
    | { state: 'available'; block: T }
    | { state: 'missing' }
    | { state: 'unreadable' }
  type ReadVersionListOutcome =
    | { state: 'available'; versions: readonly Readonly<{ version: number; slotKey: string; publishedAt: string; scheduledFor: string; manualRefresh: boolean }>[] }
    | { state: 'unreadable' }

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
