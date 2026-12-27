/**
 * 酉鸡判断记录 store 的表校验、行解析与建表迁移（从 marketOpenVerdictStore 抽出，行为不变）。
 */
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
import { marketOpenVerdictStorePolicy } from './marketOpenVerdictStorePolicy'
import type { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

const CANONICAL_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
function isCanonicalUtc(value: unknown): value is string {
  return typeof value === 'string' && CANONICAL_UTC.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

export function revisionProblem(value: unknown): string | undefined {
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
  if (r.timeline !== undefined) {
    const t = r.timeline as Partial<RecordRevision['timeline']>
    if (t === null || typeof t !== 'object' || t.schemaVersion !== 1) return 'timeline'
    if (!isCanonicalUtc(t.queuedAt) || !isCanonicalUtc(t.snapshotFrozenAt)
      || !isCanonicalUtc(t.validatedAt) || !isCanonicalUtc(t.publishedAt)) return 'timeline'
    if (t.startedAt !== null && !isCanonicalUtc(t.startedAt)) return 'timeline'
    if (t.completedAt !== undefined && t.completedAt !== null && !isCanonicalUtc(t.completedAt)) return 'timeline'
  }
  return undefined
}

export function readingsBlockProblem(value: unknown): string | undefined {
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

export function chartBlockProblem(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return 'not-object'
  const b = value as Partial<ChartSeriesBlock>
  if (b.schemaVersion !== 1) return 'schemaVersion'
  if (!isCanonicalUtc(b.asOf)) return 'asOf'
  if (!Array.isArray(b.series)) return 'series'
  return undefined
}

export function invalidationEventProblem(value: unknown): string | undefined {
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

export function checkProblem(value: unknown): string | undefined {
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

export function intradayWatchStatusProblem(value: unknown): string | undefined {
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

export function anomalyProblem(value: unknown): string | undefined {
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

export function reviewProblem(value: unknown): string | undefined {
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

export function migrate(database: ReturnType<typeof openSqliteDatabase>): void {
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

export function parseRows<TPayload>(rows: unknown, check: (value: unknown) => string | undefined): TPayload[] | undefined {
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
