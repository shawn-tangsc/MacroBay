/**
 * 申猴 → 辰龙 交接记录库（`intelligence-monkey-handoff.sqlite`；架构裁定 2026-12-24）。
 *
 * 独立 SQLite：不随 `rebuildNewsSentiment` 的 delete 被清掉。主键 `event_key`（同 key 只更新不新建）；
 * 确定性代码写，`revision` 每次 upsert +1。读口两个方法分开（event 仅 handoff；lead 仅 lead）。
 * 表/索引 SQL 与行校验映射拆在同目录 `monkeyHandoffStoreSchema.ts` / `monkeyHandoffStoreMapping.ts`。
 */
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'
import type { RetainedStore } from '@capabilities/data-sources'

import {
  MONKEY_HANDOFF_CONFIRMATIONS,
  MONKEY_HANDOFF_DECISIONS,
  MONKEY_HANDOFF_REASON_CODES,
  MONKEY_HANDOFF_TYPES,
  defaultHandoffDeliveries,
  monkeyHandoffEventKeyOf,
  type EventHandoffRecord,
  type EventHandoffWrite,
  type LeadHandoffRecord,
  type LeadHandoffWrite,
  type MonkeyHandoffCursor,
  type MonkeyHandoffReadInput,
  type MonkeyHandoffReadPage,
  type MonkeyHandoffRecord,
  type MonkeyHandoffWriteRecord
} from '../contracts/monkeyHandoff'
import { MONKEY_HANDOFF_CREATE_SQL } from './monkeyHandoffStoreSchema'
import {
  clampLimit,
  instrumentsOrThrow,
  mergeSources,
  sourcesOf,
  stringsOf,
  toRecord,
  validateWrite,
  type Row
} from './monkeyHandoffStoreMapping'

const DAY_MS = 24 * 3_600_000

export const monkeyHandoffStorePolicy = Object.freeze({
  fileName: 'intelligence-monkey-handoff.sqlite',
  schemaVersion: 1,
  /** 保留期：event 30 天、lead 7 天（过期线索无行动价值）。 */
  eventRetentionMs: 30 * DAY_MS,
  leadRetentionMs: 7 * DAY_MS,
  maximumRowsPerRun: 500
})

type Clock = () => string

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
  db.exec(MONKEY_HANDOFF_CREATE_SQL)
  // 旧库补列（2026-12-24 晚：跨源同题 relatedReleaseKey）：幂等 add column，不改 schema 版本。
  const handoffColumns = db.prepare('pragma table_info(monkey_handoff)').all() as Array<{ name?: unknown }>
  if (!handoffColumns.some((column) => column.name === 'related_release_key')) {
    db.exec('alter table monkey_handoff add column related_release_key text')
  }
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
      // 已交付（handoff）的 event 永不降级；未交付的 pending/not-handoff 可被同键的 news lead 替换。
      if (existing.handoffDecision === 'handoff' || input.sourceKind !== 'news') {
        throw new Error('monkey-handoff-event-cannot-downgrade')
      }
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
    // 去向记录：reader/yishe 沿用旧值；chenlong 按本次记录重新派生（lead→lead；event→本次 handoffDecision），
    // 不把 pending/lead 带到升级后的记录上。显式传入的 deliveries 优先。
    const derivedDeliveries = defaultHandoffDeliveries(input)
    const deliveries = input.deliveries ?? (existing === undefined
      ? derivedDeliveries
      : Object.freeze({
          reader: existing.deliveries.reader,
          yishe: existing.deliveries.yishe,
          chenlong: derivedDeliveries.chenlong
        }))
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
        ...(input.relatedReleaseKey === undefined ? {} : { relatedReleaseKey: input.relatedReleaseKey }),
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
        interpretation_summary, related_release_key, deliveries_json, revision, created_at, updated_at
      ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        related_release_key=excluded.related_release_key,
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
      record.handoffKind === 'event' ? record.relatedReleaseKey ?? null : null,
      JSON.stringify(record.deliveries),
      record.revision,
      record.createdAt,
      record.updatedAt
    )
    return record
  }

  const queryEventsPage = (input: MonkeyHandoffReadInput = {}): MonkeyHandoffReadPage => {
    const limit = clampLimit(input.limit)
    const clauses: string[] = ["handoff_kind = 'event' and handoff_decision = 'handoff'"]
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

  /**
   * 只取经 `filter` 放行的 lead（辰龙读口只留 news；r55 价值门槛也曾用同一能力）：**先过滤再分页**。
   * 逐批扫描，`keep` 对每条 lead 调用；凑满一页后继续确认是否还有下一条命中行，避免页内被过滤掉的
   * 记录导致少条、重复扫描或多给一个空页游标。
   */
  const queryLeadsFiltered = (
    input: MonkeyHandoffReadInput = {},
    keep: (record: LeadHandoffRecord) => boolean
  ): MonkeyHandoffReadPage => {
    const limit = clampLimit(input.limit)
    const baseClauses: string[] = ["handoff_kind = 'lead'"]
    const baseParams: Array<string | number> = []
    if (input.updatedSince !== undefined) { baseClauses.push('updated_at >= ?'); baseParams.push(input.updatedSince) }
    if (input.asOf !== undefined) { baseClauses.push('updated_at <= ?'); baseParams.push(input.asOf) }
    const items: LeadHandoffRecord[] = []
    let cursor = input.cursor
    let lastReturned: MonkeyHandoffCursor | undefined
    let hasMore = false
    const batchSize = 200
    for (;;) {
      const clauses = [...baseClauses]
      const params = [...baseParams]
      if (cursor !== undefined) {
        clauses.push('(updated_at > ? or (updated_at = ? and event_key > ?))')
        params.push(cursor.updatedAt, cursor.updatedAt, cursor.eventKey)
      }
      const rows = db.prepare(`select * from monkey_handoff where ${clauses.join(' and ')} order by updated_at asc, event_key asc limit ?`)
        .all(...params, batchSize) as Row[]
      if (rows.length === 0) break
      for (const row of rows) {
        const record = toRecord(row)
        if (record === undefined || record.handoffKind !== 'lead') continue
        if (!keep(record)) continue
        if (items.length >= limit) {
          // 已凑满一页还找到下一条命中行：确有下一页，游标指向本页最后一条返回项。
          hasMore = true
          break
        }
        items.push(record)
        lastReturned = { updatedAt: String(row.updated_at), eventKey: String(row.event_key) }
      }
      if (hasMore) break
      if (rows.length < batchSize) break
      const lastRow = rows[rows.length - 1]!
      cursor = { updatedAt: String(lastRow.updated_at), eventKey: String(lastRow.event_key) }
    }
    const nextCursor = hasMore ? lastReturned : undefined
    return { items: Object.freeze(items), ...(nextCursor === undefined ? {} : { nextCursor }) }
  }

  /** 只删 lead 行（按 event_key 精确命中）；event / hot 行不动。返回被删的行（备份/审计用）。 */
  const deleteLeadByEventKey = (eventKey: string): LeadHandoffRecord | undefined => {
    const existing = getByEventKey(eventKey)
    if (existing === undefined || existing.handoffKind !== 'lead') return undefined
    db.prepare("delete from monkey_handoff where event_key = ? and handoff_kind = 'lead'").run(eventKey)
    return existing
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

  return {
    getByEventKey,
    upsert,
    queryEvents: queryEventsPage,
    queryLeadsFiltered,
    deleteLeadByEventKey,
    pruneMonkeyHandoffs
  }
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
