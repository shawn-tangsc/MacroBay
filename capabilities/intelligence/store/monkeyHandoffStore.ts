/**
 * 申猴 → 辰龙 交接记录库（`intelligence-monkey-handoff.sqlite`；架构裁定 2026-12-24）。
 *
 * 独立 SQLite：不随 `rebuildNewsSentiment` 的 delete 被清掉。主键 `event_key`（同 key 只更新不新建）；
 * 确定性代码写，`revision` 每次 upsert +1。读口两个方法分开（event 仅 handoff；lead 仅 lead）。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import type { RetainedStore } from '@capabilities/data-sources'

import {
  MONKEY_HANDOFF_CONFIRMATIONS,
  MONKEY_HANDOFF_DECISIONS,
  MONKEY_HANDOFF_REASON_CODES,
  MONKEY_HANDOFF_SOURCE_KINDS,
  MONKEY_HANDOFF_TYPES,
  defaultHandoffDeliveries,
  isMonkeyHandoffInPool,
  monkeyHandoffEventKeyOf,
  type EventHandoffRecord,
  type EventHandoffWrite,
  type LeadHandoffRecord,
  type LeadHandoffWrite,
  type MonkeyHandoffCursor,
  type MonkeyHandoffDeliveries,
  type MonkeyHandoffInstrument,
  type MonkeyHandoffReadInput,
  type MonkeyHandoffReadPage,
  type MonkeyHandoffRecord,
  type MonkeyHandoffSource,
  type MonkeyHandoffWriteRecord
} from '../contracts/monkeyHandoff'

const DAY_MS = 24 * 3_600_000

export const monkeyHandoffStorePolicy = Object.freeze({
  fileName: 'intelligence-monkey-handoff.sqlite',
  schemaVersion: 1,
  /** 保留期：event 30 天、lead 7 天（过期线索无行动价值）。 */
  eventRetentionMs: 30 * DAY_MS,
  leadRetentionMs: 7 * DAY_MS,
  maximumRowsPerRun: 500
})

const CREATE_SQL = `
  create table if not exists monkey_handoff (
    event_key text primary key,
    handoff_id text not null,
    handoff_kind text not null check (handoff_kind in ('event','lead')),
    source_kind text,
    source_ref_json text,
    message_id text,
    title text not null,
    subject text,
    fact text,
    type text,
    confirmation text,
    confirmed_at text,
    first_seen_at text not null,
    data_cutoff text not null,
    magnitude_tier text,
    sensitivity text,
    affected_instruments_json text not null default '[]',
    sources_json text not null default '[]',
    gaps_json text not null default '[]',
    reason text,
    reason_code text,
    handoff_decision text,
    interpretation_summary text,
    deliveries_json text not null default '{}',
    revision integer not null default 1,
    created_at text not null,
    updated_at text not null
  );
  create index if not exists idx_monkey_handoff_kind_updated on monkey_handoff(handoff_kind, updated_at);
`

type Row = Record<string, unknown>
type Clock = () => string

function isoOrThrow(value: unknown, field: string): string {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) {
    throw new Error(`monkey-handoff-invalid-${field}`)
  }
  return new Date(value).toISOString()
}

function textOrUndefined(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim().length > 0 ? value : undefined
}

function instrumentsOrThrow(value: unknown): readonly MonkeyHandoffInstrument[] {
  if (!Array.isArray(value)) throw new Error('monkey-handoff-invalid-instruments')
  const seen = new Set<string>()
  const out: MonkeyHandoffInstrument[] = []
  for (const item of value) {
    if (item === null || typeof item !== 'object') throw new Error('monkey-handoff-invalid-instruments')
    const entry = item as { symbol?: unknown; kind?: unknown }
    if (typeof entry.symbol !== 'string' || (entry.kind !== 'crypto' && entry.kind !== 'equity')) {
      throw new Error('monkey-handoff-invalid-instruments')
    }
    if (!isMonkeyHandoffInPool(entry.symbol, entry.kind)) {
      throw new Error(`monkey-handoff-instrument-out-of-pool:${entry.symbol}`)
    }
    const symbol = entry.symbol.trim().toUpperCase()
    const key = `${entry.kind}:${symbol}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(Object.freeze({ symbol, kind: entry.kind }))
  }
  return Object.freeze(out)
}

function sourcesOf(value: unknown): readonly MonkeyHandoffSource[] {
  if (!Array.isArray(value)) throw new Error('monkey-handoff-invalid-sources')
  const out: MonkeyHandoffSource[] = []
  for (const source of value) {
    if (source === null || typeof source !== 'object') throw new Error('monkey-handoff-invalid-sources')
    const entry = source as Record<string, unknown>
    if (typeof entry.name !== 'string' || entry.name.length === 0) throw new Error('monkey-handoff-invalid-sources')
    out.push(Object.freeze({
      name: entry.name,
      ...(typeof entry.url === 'string' ? { url: entry.url } : {}),
      ...(typeof entry.sourceId === 'string' ? { sourceId: entry.sourceId } : {}),
      ...(typeof entry.publishedAt === 'string' ? { publishedAt: entry.publishedAt } : {})
    }))
  }
  return Object.freeze(out)
}

function stringsOf(value: unknown, field: string): readonly string[] {
  if (value === undefined) return Object.freeze([])
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new Error(`monkey-handoff-invalid-${field}`)
  }
  return Object.freeze([...value])
}

function validateWrite(record: MonkeyHandoffWriteRecord): void {
  const value = record as unknown as Record<string, unknown>
  if (typeof record.handoffId !== 'string' || record.handoffId.trim().length === 0) throw new Error('monkey-handoff-invalid-handoffId')
  if (typeof record.title !== 'string' || record.title.length === 0) throw new Error('monkey-handoff-invalid-title')
  isoOrThrow(record.firstSeenAt, 'firstSeenAt')
  isoOrThrow(record.dataCutoff, 'dataCutoff')
  instrumentsOrThrow(record.affectedInstruments)
  if (record.handoffKind === 'event') {
    if (typeof record.messageId !== 'string' || record.messageId.length === 0) throw new Error('monkey-handoff-invalid-messageId')
    if (!MONKEY_HANDOFF_TYPES.includes(record.type)) throw new Error('monkey-handoff-invalid-type')
    if (!MONKEY_HANDOFF_CONFIRMATIONS.includes(record.confirmation)) throw new Error('monkey-handoff-invalid-confirmation')
    if (record.magnitude !== 'high' && record.magnitude !== 'medium' && record.magnitude !== 'low') throw new Error('monkey-handoff-invalid-magnitude')
    if (record.sensitivity !== 'high' && record.sensitivity !== 'medium' && record.sensitivity !== 'low') throw new Error('monkey-handoff-invalid-sensitivity')
    if (!MONKEY_HANDOFF_DECISIONS.includes(record.handoffDecision)) throw new Error('monkey-handoff-invalid-decision')
    if (record.reasonCode !== undefined && !MONKEY_HANDOFF_REASON_CODES.includes(record.reasonCode)) {
      throw new Error('monkey-handoff-invalid-reasonCode')
    }
    if (record.confirmedAt !== null && record.confirmedAt !== undefined) isoOrThrow(record.confirmedAt, 'confirmedAt')
    sourcesOf(record.sources)
    stringsOf(record.gaps, 'gaps')
    return
  }
  // lead 不带 event 字段（判别联合的类型约束另加运行时守卫，防止 JS/强转写入假值）。
  for (const forbidden of ['confirmation', 'handoffDecision', 'type', 'magnitude', 'sensitivity']) {
    if (value[forbidden] !== undefined) throw new Error(`monkey-handoff-lead-has-event-field:${forbidden}`)
  }
  if (!MONKEY_HANDOFF_SOURCE_KINDS.includes(record.sourceKind)) throw new Error('monkey-handoff-invalid-sourceKind')
  const sourceRef = record.sourceRef
  if (sourceRef === null || typeof sourceRef !== 'object' || Array.isArray(sourceRef)) {
    throw new Error('monkey-handoff-invalid-sourceRef')
  }
  if (typeof record.reason !== 'string' || record.reason.trim().length === 0) throw new Error('monkey-handoff-invalid-reason')
  stringsOf(record.gaps, 'gaps')
}

function parseJson(value: unknown, fallback: unknown): unknown {
  if (typeof value !== 'string' || value.length === 0) return fallback
  try {
    return JSON.parse(value) as unknown
  } catch {
    return fallback
  }
}

function deliveriesOf(value: unknown, fallback: MonkeyHandoffDeliveries): MonkeyHandoffDeliveries {
  const parsed = parseJson(value, undefined)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
  const record = parsed as Record<string, unknown>
  const reader = record.reader === 'delivered' || record.reader === 'not-delivered' ? record.reader : fallback.reader
  const yishe = record.yishe === 'delivered' || record.yishe === 'not-delivered' ? record.yishe : fallback.yishe
  const chenlong = ['handoff', 'pending', 'not-handoff', 'lead', 'not-delivered'].includes(String(record.chenlong))
    ? record.chenlong as MonkeyHandoffDeliveries['chenlong']
    : fallback.chenlong
  return Object.freeze({ reader, yishe, chenlong })
}

function toRecord(row: Row): MonkeyHandoffRecord | undefined {
  if (typeof row.event_key !== 'string' || typeof row.handoff_id !== 'string' || typeof row.title !== 'string') return undefined
  const kind = row.handoff_kind === 'lead' ? 'lead' : row.handoff_kind === 'event' ? 'event' : undefined
  if (kind === undefined) return undefined
  const firstSeenAt = typeof row.first_seen_at === 'string' ? row.first_seen_at : undefined
  const dataCutoff = typeof row.data_cutoff === 'string' ? row.data_cutoff : undefined
  const createdAt = typeof row.created_at === 'string' ? row.created_at : undefined
  const updatedAt = typeof row.updated_at === 'string' ? row.updated_at : undefined
  if (firstSeenAt === undefined || dataCutoff === undefined || createdAt === undefined || updatedAt === undefined) return undefined
  const affected = instrumentsOfLenient(row.affected_instruments_json)
  const base = {
    handoffId: row.handoff_id,
    eventKey: row.event_key,
    title: row.title,
    ...(textOrUndefined(row.subject) === undefined ? {} : { subject: textOrUndefined(row.subject)! }),
    firstSeenAt,
    dataCutoff,
    affectedInstruments: affected,
    revision: typeof row.revision === 'number' ? row.revision : 1,
    createdAt,
    updatedAt
  }
  if (kind === 'lead') {
    const sourceKind = row.source_kind
    if (!MONKEY_HANDOFF_SOURCE_KINDS.includes(sourceKind as never)) return undefined
    const sourceRef = parseJson(row.source_ref_json, undefined)
    if (sourceRef === null || typeof sourceRef !== 'object' || Array.isArray(sourceRef)) return undefined
    const reason = textOrUndefined(row.reason)
    if (reason === undefined) return undefined
    const deliveries = deliveriesOf(row.deliveries_json, {
      reader: 'delivered', yishe: 'delivered', chenlong: 'lead'
    })
    const record: LeadHandoffRecord = {
      ...base,
      handoffKind: 'lead',
      ...(textOrUndefined(row.message_id) === undefined ? {} : { messageId: textOrUndefined(row.message_id)! }),
      sourceKind: sourceKind as LeadHandoffRecord['sourceKind'],
      sourceRef: sourceRef as Record<string, unknown>,
      reason,
      ...(textOrUndefined(row.fact) === undefined ? {} : { fact: textOrUndefined(row.fact)! }),
      ...(Array.isArray(parseJson(row.gaps_json, [])) && (parseJson(row.gaps_json, []) as unknown[]).length > 0
        ? { gaps: stringsOf(parseJson(row.gaps_json, []), 'gaps') }
        : {}),
      deliveries
    }
    return Object.freeze(record)
  }
  const decision = row.handoff_decision
  if (!MONKEY_HANDOFF_DECISIONS.includes(decision as never)) return undefined
  const confirmation = row.confirmation
  if (!MONKEY_HANDOFF_CONFIRMATIONS.includes(confirmation as never)) return undefined
  const type = row.type
  if (!MONKEY_HANDOFF_TYPES.includes(type as never)) return undefined
  const deliveries = deliveriesOf(row.deliveries_json, {
    reader: 'delivered', yishe: 'delivered', chenlong: decision as MonkeyHandoffDeliveries['chenlong']
  })
  const record: EventHandoffRecord = {
    ...base,
    handoffKind: 'event',
    messageId: typeof row.message_id === 'string' ? row.message_id : '',
    type: type as EventHandoffRecord['type'],
    confirmation: confirmation as EventHandoffRecord['confirmation'],
    confirmedAt: typeof row.confirmed_at === 'string' ? row.confirmed_at : null,
    magnitude: row.magnitude_tier === 'high' || row.magnitude_tier === 'medium' || row.magnitude_tier === 'low' ? row.magnitude_tier : 'low',
    sensitivity: row.sensitivity === 'high' || row.sensitivity === 'medium' || row.sensitivity === 'low' ? row.sensitivity : 'low',
    sources: sourcesOfLenient(row.sources_json),
    gaps: Array.isArray(parseJson(row.gaps_json, [])) ? stringsOf(parseJson(row.gaps_json, []), 'gaps') : [],
    ...(textOrUndefined(row.fact) === undefined ? {} : { fact: textOrUndefined(row.fact)! }),
    ...(textOrUndefined(row.interpretation_summary) === undefined ? {} : { interpretationSummary: textOrUndefined(row.interpretation_summary)! }),
    handoffDecision: decision as EventHandoffRecord['handoffDecision'],
    ...(row.reason_code !== null && typeof row.reason_code === 'string' && MONKEY_HANDOFF_REASON_CODES.includes(row.reason_code as never)
      ? { reasonCode: row.reason_code as EventHandoffRecord['reasonCode'] }
      : {}),
    deliveries
  }
  return Object.freeze(record)
}

function instrumentsOfLenient(value: unknown): readonly MonkeyHandoffInstrument[] {
  const parsed = parseJson(value, [])
  if (!Array.isArray(parsed)) return Object.freeze([])
  const out: MonkeyHandoffInstrument[] = []
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue
    const entry = item as { symbol?: unknown; kind?: unknown }
    if (typeof entry.symbol === 'string' && (entry.kind === 'crypto' || entry.kind === 'equity')) {
      out.push(Object.freeze({ symbol: entry.symbol, kind: entry.kind }))
    }
  }
  return Object.freeze(out)
}

function sourcesOfLenient(value: unknown): readonly MonkeyHandoffSource[] {
  const parsed = parseJson(value, [])
  if (!Array.isArray(parsed)) return Object.freeze([])
  const out: MonkeyHandoffSource[] = []
  for (const item of parsed) {
    if (item === null || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    if (typeof entry.name !== 'string' || entry.name.length === 0) continue
    out.push(Object.freeze({
      name: entry.name,
      ...(typeof entry.url === 'string' ? { url: entry.url } : {}),
      ...(typeof entry.sourceId === 'string' ? { sourceId: entry.sourceId } : {}),
      ...(typeof entry.publishedAt === 'string' ? { publishedAt: entry.publishedAt } : {})
    }))
  }
  return Object.freeze(out)
}

function mergeSources(
  previous: readonly MonkeyHandoffSource[],
  incoming: readonly MonkeyHandoffSource[]
): readonly MonkeyHandoffSource[] {
  const seen = new Set<string>()
  const out: MonkeyHandoffSource[] = []
  for (const source of [...previous, ...incoming]) {
    const key = `${source.name}|${source.url ?? ''}|${source.sourceId ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push(source)
  }
  return Object.freeze(out)
}

function clampLimit(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 50
  return Math.max(1, Math.min(200, numeric))
}

export type MonkeyHandoffStore = ReturnType<typeof createMonkeyHandoffStore>

export function createMonkeyHandoffStore(
  filePath: string,
  options: Readonly<{ now?: Clock }> = {}
) {
  if (filePath !== ':memory:') mkdirSync(dirname(filePath), { recursive: true })
  const db = openSqliteDatabase(filePath)
  db.exec('pragma synchronous = full;')
  const versionRow = db.prepare('pragma user_version').get() as { user_version?: number } | undefined
  const currentVersion = typeof versionRow?.user_version === 'number' ? versionRow.user_version : 0
  if (currentVersion > monkeyHandoffStorePolicy.schemaVersion) {
    db.close()
    throw new Error('monkey-handoff-store-schema-newer-than-supported')
  }
  db.exec(CREATE_SQL)
  if (currentVersion < monkeyHandoffStorePolicy.schemaVersion) db.exec(`pragma user_version = ${monkeyHandoffStorePolicy.schemaVersion}`)
  const now: Clock = options.now ?? (() => new Date().toISOString())

  const getByEventKey = (eventKey: string): MonkeyHandoffRecord | undefined => {
    const row = db.prepare('select * from monkey_handoff where event_key = ?').get(eventKey) as Row | undefined
    return row === undefined ? undefined : toRecord(row)
  }

  const upsert = (input: MonkeyHandoffWriteRecord): MonkeyHandoffRecord => {
    validateWrite(input)
    const eventKey = monkeyHandoffEventKeyOf(input.handoffId)
    const existing = getByEventKey(eventKey)
    if (existing !== undefined && existing.handoffId !== input.handoffId) {
      throw new Error('monkey-handoff-event-key-identity-conflict')
    }
    if (existing?.handoffKind === 'event' && input.handoffKind === 'lead') {
      throw new Error('monkey-handoff-event-cannot-downgrade')
    }
    if (existing?.handoffKind === 'lead' && input.handoffKind === 'event' && existing.sourceKind !== 'news') {
      throw new Error('monkey-handoff-lead-cannot-upgrade-outside-news')
    }
    const updatedAt = new Date(now()).toISOString()
    const firstSeenAt = existing?.firstSeenAt ?? new Date(input.firstSeenAt).toISOString()
    const createdAt = existing?.createdAt ?? updatedAt
    const revision = existing === undefined ? 1 : existing.revision + 1
    const dataCutoff = new Date(input.dataCutoff).toISOString()
    const affectedInstruments = instrumentsOrThrow(input.affectedInstruments)
    const existingConfirmedAt = existing?.handoffKind === 'event' ? existing.confirmedAt : null
    const confirmedAt = input.handoffKind === 'event'
      ? existingConfirmedAt ?? (
        input.confirmation === 'rumor'
          ? null
          : input.confirmedAt === null || input.confirmedAt === undefined
            ? updatedAt
            : new Date(input.confirmedAt).toISOString()
      )
      : null
    const deliveries = input.deliveries ?? existing?.deliveries ?? defaultHandoffDeliveries(input)
    const sources = input.handoffKind === 'event'
      ? mergeSources(existing?.handoffKind === 'event' ? existing.sources : [], sourcesOf(input.sources))
      : []
    const gaps = input.gaps === undefined ? [] : stringsOf(input.gaps, 'gaps')
    const record = input.handoffKind === 'event'
      ? Object.freeze({
        handoffId: input.handoffId,
        handoffKind: 'event' as const,
        eventKey,
        messageId: input.messageId,
        title: input.title,
        ...(input.subject === undefined ? {} : { subject: input.subject }),
        ...(input.fact === undefined ? {} : { fact: input.fact }),
        type: input.type,
        confirmation: input.confirmation,
        confirmedAt,
        firstSeenAt,
        dataCutoff,
        magnitude: input.magnitude,
        sensitivity: input.sensitivity,
        affectedInstruments,
        sources,
        gaps,
        ...(input.interpretationSummary === undefined ? {} : { interpretationSummary: input.interpretationSummary }),
        handoffDecision: input.handoffDecision,
        ...(input.reasonCode === undefined ? {} : { reasonCode: input.reasonCode }),
        revision,
        createdAt,
        updatedAt,
        deliveries
      } satisfies EventHandoffRecord)
      : Object.freeze({
        handoffId: input.handoffId,
        handoffKind: 'lead' as const,
        eventKey,
        ...(input.messageId === undefined ? {} : { messageId: input.messageId }),
        title: input.title,
        ...(input.subject === undefined ? {} : { subject: input.subject }),
        sourceKind: input.sourceKind,
        sourceRef: input.sourceRef,
        reason: input.reason,
        ...(input.fact === undefined ? {} : { fact: input.fact }),
        firstSeenAt,
        dataCutoff,
        affectedInstruments,
        ...(input.gaps === undefined ? {} : { gaps }),
        revision,
        createdAt,
        updatedAt,
        deliveries
      } satisfies LeadHandoffRecord)
    db.prepare(`
      insert into monkey_handoff (
        event_key, handoff_id, handoff_kind, source_kind, source_ref_json, message_id, title, subject, fact, type,
        confirmation, confirmed_at, first_seen_at, data_cutoff, magnitude_tier, sensitivity,
        affected_instruments_json, sources_json, gaps_json, reason, reason_code, handoff_decision,
        interpretation_summary, deliveries_json, revision, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      on conflict(event_key) do update set
        handoff_id=excluded.handoff_id,
        handoff_kind=excluded.handoff_kind,
        source_kind=excluded.source_kind,
        source_ref_json=excluded.source_ref_json,
        message_id=excluded.message_id,
        title=excluded.title,
        subject=excluded.subject,
        fact=excluded.fact,
        type=excluded.type,
        confirmation=excluded.confirmation,
        confirmed_at=excluded.confirmed_at,
        first_seen_at=excluded.first_seen_at,
        data_cutoff=excluded.data_cutoff,
        magnitude_tier=excluded.magnitude_tier,
        sensitivity=excluded.sensitivity,
        affected_instruments_json=excluded.affected_instruments_json,
        sources_json=excluded.sources_json,
        gaps_json=excluded.gaps_json,
        reason=excluded.reason,
        reason_code=excluded.reason_code,
        handoff_decision=excluded.handoff_decision,
        interpretation_summary=excluded.interpretation_summary,
        deliveries_json=excluded.deliveries_json,
        revision=excluded.revision,
        created_at=excluded.created_at,
        updated_at=excluded.updated_at
    `).run(
      record.eventKey,
      record.handoffId,
      record.handoffKind,
      record.handoffKind === 'lead' ? record.sourceKind : null,
      record.handoffKind === 'lead' ? JSON.stringify(record.sourceRef) : null,
      record.handoffKind === 'event' ? record.messageId : record.messageId ?? null,
      record.title,
      record.subject ?? null,
      record.fact ?? null,
      record.handoffKind === 'event' ? record.type : null,
      record.handoffKind === 'event' ? record.confirmation : null,
      record.handoffKind === 'event' ? record.confirmedAt : null,
      record.firstSeenAt,
      record.dataCutoff,
      record.handoffKind === 'event' ? record.magnitude : null,
      record.handoffKind === 'event' ? record.sensitivity : null,
      JSON.stringify(record.affectedInstruments),
      JSON.stringify(record.handoffKind === 'event' ? record.sources : []),
      JSON.stringify(record.gaps ?? []),
      record.handoffKind === 'lead' ? record.reason : null,
      record.handoffKind === 'event' ? record.reasonCode ?? null : null,
      record.handoffKind === 'event' ? record.handoffDecision : null,
      record.handoffKind === 'event' ? record.interpretationSummary ?? null : null,
      JSON.stringify(record.deliveries),
      record.revision,
      record.createdAt,
      record.updatedAt
    )
    return record
  }

  const queryPage = (kind: 'event' | 'lead', input: MonkeyHandoffReadInput = {}): MonkeyHandoffReadPage => {
    const limit = clampLimit(input.limit)
    const clauses: string[] = [kind === 'event'
      ? "handoff_kind = 'event' and handoff_decision = 'handoff'"
      : "handoff_kind = 'lead'"]
    const params: Array<string | number> = []
    if (input.updatedSince !== undefined) { clauses.push('updated_at >= ?'); params.push(input.updatedSince) }
    if (input.asOf !== undefined) { clauses.push('updated_at <= ?'); params.push(input.asOf) }
    if (input.cursor !== undefined) {
      clauses.push('(updated_at > ? or (updated_at = ? and event_key > ?))')
      params.push(input.cursor.updatedAt, input.cursor.updatedAt, input.cursor.eventKey)
    }
    const rows = db.prepare(`select * from monkey_handoff where ${clauses.join(' and ')} order by updated_at asc, event_key asc limit ?`)
      .all(...params, limit + 1) as Row[]
    const pageRows = rows.slice(0, limit)
    const items = pageRows.map(toRecord).filter((record): record is MonkeyHandoffRecord => record !== undefined)
    const last = pageRows[pageRows.length - 1]
    const nextCursor: MonkeyHandoffCursor | undefined = rows.length > limit && last !== undefined
      ? { updatedAt: String(last.updated_at), eventKey: String(last.event_key) }
      : undefined
    return { items: Object.freeze(items), ...(nextCursor === undefined ? {} : { nextCursor }) }
  }

  const pruneMonkeyHandoffs = (input: Readonly<{ atMs?: number }> = {}): Readonly<{ deleted: number; capped: boolean }> => {
    const atMs = input.atMs ?? Date.parse(now())
    const eventCutoff = new Date(atMs - monkeyHandoffStorePolicy.eventRetentionMs).toISOString()
    const leadCutoff = new Date(atMs - monkeyHandoffStorePolicy.leadRetentionMs).toISOString()
    const maxRows = monkeyHandoffStorePolicy.maximumRowsPerRun
    const candidates = db.prepare(`
      select event_key from monkey_handoff
      where (handoff_kind = 'event' and updated_at < ?) or (handoff_kind = 'lead' and updated_at < ?)
      order by updated_at asc limit ?
    `).all(eventCutoff, leadCutoff, maxRows + 1) as Row[]
    const capped = candidates.length > maxRows
    const toDelete = candidates.slice(0, maxRows)
    if (toDelete.length === 0) return { deleted: 0, capped: false }
    db.exec('begin immediate')
    try {
      const statement = db.prepare('delete from monkey_handoff where event_key = ?')
      for (const row of toDelete) statement.run(String(row.event_key))
      db.exec('commit')
    } catch (error) {
      db.exec('rollback')
      throw error
    }
    return { deleted: toDelete.length, capped }
  }

  return { getByEventKey, upsert, queryEvents: (input?: MonkeyHandoffReadInput) => queryPage('event', input), queryLeads: (input?: MonkeyHandoffReadInput) => queryPage('lead', input), pruneMonkeyHandoffs }
}

export function createMonkeyHandoffRetentionTarget(store: Pick<MonkeyHandoffStore, 'pruneMonkeyHandoffs'>): RetainedStore {
  return {
    retention: ({ atMs }) => {
      const result = store.pruneMonkeyHandoffs({ atMs })
      return { thinned: 0, deleted: result.deleted, oldestKeptAtMs: null, capped: result.capped }
    },
    note: () => undefined
  }
}
