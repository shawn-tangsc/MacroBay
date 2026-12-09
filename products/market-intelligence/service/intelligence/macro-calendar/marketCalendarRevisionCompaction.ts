import type { DatabaseSync } from 'node:sqlite'

import { gunzipSync, gzipSync } from 'node:zlib'
import {
  payloadBytesHash,
  readPayloadBytes,
  writeVerifiedPayloadBytes,
  type ReadPayloadBytesResult,
  type WriteVerifiedPayloadResult
} from '../storage/contentAddressedPayloads'
import { calendarRevisionRetentionPolicy, ensureCalendarRevisionArchiveTable } from './marketCalendarRevisionRetention'

/**
 * **日历值修订表的存量压缩**（架构师 2026-12-09 实测：177 万行里 98.9% 是同值重复记账）。
 *
 * 保留三样，其余归档后从热表删掉：
 * 1. **每格最新一条**（并列最新全留）：回答「这一格现在是什么」，多留一行无害、删错一行就再也算不出来；
 * 2. **取值或判定发生变化的那一行**：修订表记的是「值变了」，同一格连着十轮同一个值只该留第一行；
 * 3. **`conflict:cross-source` 全部留**：冲突互指是审计证据，不参与压缩。
 *
 * 三条边界（与保留期同一套，别另造）：
 * - 归档复用日历线已实现的内容寻址载荷 + `mi_calendar_value_revision_archives` 索引，**不新造第二张表**；
 *   同一月份接着已有 `part` 往后编号，绝不覆盖已有载荷；
 * - **先归档、验过再删**：文件写失败或读回校验不过 → 一条都不删；
 * - **对账不过一条都不删**：`归档行数 + 保留行数 = 原行数`，且**逐格**相等。
 *
 * 幂等怎么来的：删除集是**每次按当前热表重算**的；跑完一遍之后热表里只剩该留的行，再算一次删除集就是空，
 * 于是第二遍返回「0 行归档、0 行删除」。归档索引与删除在**同一个事务**里提交——中途崩了，文件可能已经在
 * 磁盘上，但索引与热表都没动；下次重算得到同一份内容，落到同一个（内容寻址）文件，不会多出一份。
 */
export const calendarRevisionCompactionPolicy = Object.freeze({
  table: 'mi_calendar_value_revisions',
  archiveTable: calendarRevisionRetentionPolicy.archiveTable,
  /** 冲突互指的行永远不压缩：它是「两条源给出不同值」的审计证据。 */
  conflictDecision: 'conflict:cross-source',
  /** 单个载荷最多行数；超过按月拆 part（与保留期同一个常量口径）。 */
  maximumRowsPerPayload: 200_000
})

const CELL_COLUMNS = ['country_code', 'metric_key', 'period_key', 'first_scheduled_date', 'field'] as const
const KEEP_TABLE = 'calendar_revision_compaction_keep'
const DELETE_TABLE = 'calendar_revision_compaction_delete'

const TABLE = calendarRevisionCompactionPolicy.table

type Row = Record<string, unknown>

export type CalendarRevisionCompactionPlan = Readonly<{
  totalRows: number
  keepRows: number
  deleteRows: number
  cells: number
  conflicts: number
  months: readonly Readonly<{ month: string; rows: number }>[]
}>

function count(database: DatabaseSync, sql: string): number {
  return (database.prepare(sql).get() as { n: number }).n
}

/**
 * 建「该留的行」与「该删的行」两张临时表，并把数算出来。**只读热表**，不动一个字节。
 *
 * 为什么用窗口函数而不是相关子查询：真库 177 万行时相关子查询是 177 万次索引查找（跑了几分钟没完），
 * 一次分区排序 10 秒就够。分区键是**格**（不含 provider）：同一格换来源写同一个值，仍算重复记账。
 */
export function planCalendarRevisionCompaction(database: DatabaseSync): CalendarRevisionCompactionPlan {
  database.exec(`drop table if exists temp.${KEEP_TABLE}`)
  database.exec(`create temp table ${KEEP_TABLE} as
    select rowid from (
      select rowid, decision, value_after, observed_at,
        lag(value_after) over w as prev_value,
        lag(decision) over w as prev_decision,
        max(observed_at) over (partition by ${CELL_COLUMNS.join(', ')}) as cell_max
      from ${TABLE}
      window w as (partition by ${CELL_COLUMNS.join(', ')}
                   order by observed_at asc, provider_id asc, rowid asc)
    )
    where decision = '${calendarRevisionCompactionPolicy.conflictDecision}'
       or observed_at = cell_max
       or prev_decision is null
       or prev_value is not value_after
       or prev_decision is not decision`)
  database.exec(`create unique index temp.${KEEP_TABLE}_rowid on ${KEEP_TABLE}(rowid)`)

  database.exec(`drop table if exists temp.${DELETE_TABLE}`)
  database.exec(`create temp table ${DELETE_TABLE} as
    select t.rowid as rowid, substr(t.observed_at, 1, 7) as month
      from ${TABLE} t
     where not exists (select 1 from temp.${KEEP_TABLE} k where k.rowid = t.rowid)`)
  database.exec(`create index temp.${DELETE_TABLE}_month on ${DELETE_TABLE}(month, rowid)`)

  return Object.freeze({
    totalRows: count(database, `select count(*) n from ${TABLE}`),
    keepRows: count(database, `select count(*) n from temp.${KEEP_TABLE}`),
    deleteRows: count(database, `select count(*) n from temp.${DELETE_TABLE}`),
    cells: count(database, `select count(*) n from (select distinct ${CELL_COLUMNS.join(', ')} from ${TABLE})`),
    conflicts: count(database, `select count(*) n from ${TABLE}
      where decision = '${calendarRevisionCompactionPolicy.conflictDecision}'`),
    months: database.prepare(`select month, count(*) n from temp.${DELETE_TABLE} group by month order by month asc`)
      .all().map((row) => Object.freeze({ month: (row as { month: string }).month, rows: (row as { n: number }).n }))
  })
}

export type CalendarRevisionCompactionIo = Readonly<{
  writeBytes: (input: Readonly<{ directory: string; bytes: Uint8Array; expectedHash: string;
    temporarySequence: number; extension: 'gz' }>) => WriteVerifiedPayloadResult
  readBytes: (input: Readonly<{ directory: string; fileRef: string; expectedHash?: string }>) =>
    ReadPayloadBytesResult
}>

export type CalendarRevisionCompactionFailure = Readonly<{
  month: string
  reason: 'archive-write-failed' | 'archive-verify-failed' | 'row-count-mismatch' | 'index-write-failed'
    | 'reconcile-mismatch' | 'delete-count-mismatch'
  detail?: string
}>

export type CalendarRevisionCompactionReport = Readonly<{
  totalRows: number
  keepRows: number
  archived: readonly Readonly<{ month: string; part: number; fileRef: string; rows: number; bytes: number;
    storedBytes: number; reused: boolean }>[]
  deleted: number
  rowsAfter: number
  cells: number
  conflicts: number
  failed?: CalendarRevisionCompactionFailure
}>

const EMPTY_REPORT = (plan: CalendarRevisionCompactionPlan): CalendarRevisionCompactionReport => Object.freeze({
  totalRows: plan.totalRows,
  keepRows: plan.totalRows,
  archived: Object.freeze([]),
  deleted: 0,
  rowsAfter: plan.totalRows,
  cells: plan.cells,
  conflicts: plan.conflicts
})

/** 一条修订原样成一行（字段顺序固定；与保留期归档同一形状，读回时不必猜）。 */
function toJsonLine(row: Row): string {
  return JSON.stringify({
    countryCode: row.country_code, metricKey: row.metric_key, periodKey: row.period_key,
    firstScheduledDate: row.first_scheduled_date, field: row.field,
    valueBefore: row.value_before, valueAfter: row.value_after, decision: row.decision,
    providerId: row.provider_id, sourceEventId: row.source_event_id, parserVersion: row.parser_version,
    observedAt: row.observed_at, incomingHash: row.incoming_hash,
    ...(row.raw_record_id === null ? {} : { rawRecordId: row.raw_record_id }),
    ...(row.conflict_with_provider_id === null ? {} : { conflictWithProviderId: row.conflict_with_provider_id }),
    ...(row.conflict_with_source_event_id === null
      ? {}
      : { conflictWithSourceEventId: row.conflict_with_source_event_id })
  })
}

const cellOf = (row: Row): string => CELL_COLUMNS.map((column) => String(row[column])).join('\u0001')

/**
 * 压缩存量：归档 → 对账 → 删。**归档与对账任何一步不过，热表一个字节都不动。**
 *
 * `dryRun` 只算不写：返回计划数，热表与归档都不碰（副本上先看数用）。
 */
export async function compactCalendarRevisionRows(
  database: DatabaseSync,
  input: Readonly<{
    directory: string
    dryRun?: boolean
    io?: CalendarRevisionCompactionIo
    log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
  }>
): Promise<CalendarRevisionCompactionReport> {
  const io = input.io ?? { writeBytes: writeVerifiedPayloadBytes, readBytes: readPayloadBytes }
  const plan = planCalendarRevisionCompaction(database)
  if (plan.deleteRows === 0 || input.dryRun === true) return EMPTY_REPORT(plan)

  ensureCalendarRevisionArchiveTable(database)
  const pendingIndex: Array<{ month: string; part: number; hash: string; fileRef: string; rows: number;
    bytes: number; storedBytes: number }> = []
  const archived: Array<{ month: string; part: number; fileRef: string; rows: number; bytes: number;
    storedBytes: number; reused: boolean }> = []
  const archivedPerCell = new Map<string, number>()
  let temporarySequence = 0

  for (const month of plan.months) {
    // 接着已有 part 往后编号：**绝不覆盖已有载荷**（那张索引的主键是 month+part）。
    const usedPart = (database.prepare(`select coalesce(max(part), -1) part from ${calendarRevisionCompactionPolicy.archiveTable}
      where month = ?`).get(month.month) as { part: number }).part
    let nextPart = usedPart + 1
    const monthRows = month.rows
    const parts = Math.max(1, Math.ceil(monthRows / calendarRevisionCompactionPolicy.maximumRowsPerPayload))
    for (let part = 0; part < parts; part += 1) {
      const offset = part * calendarRevisionCompactionPolicy.maximumRowsPerPayload
      const rows = database.prepare(`select t.rowid, t.* from temp.${DELETE_TABLE} d
          join ${TABLE} t on t.rowid = d.rowid
         where d.month = ? order by d.rowid asc limit ? offset ?`)
        .all(month.month, calendarRevisionCompactionPolicy.maximumRowsPerPayload, offset) as Row[]
      if (rows.length === 0) continue
      const body = rows.map(toJsonLine).join('\n')
      // **压缩存储**（Chief 2026-12-09）：哈希按压缩后的字节算，文件名 `<hash>.gz`；
      // 明文只用于行数与 `bytes`（解压后大小）。gzip 头里不写时间戳，同一份正文永远得到同一个哈希。
      const compressed = gzipSync(Buffer.from(body, 'utf8'))
      const hash = payloadBytesHash(compressed)

      // 上一次跑到一半崩在这：同一份内容已在索引里 → 复用，不写第二份（内容寻址本来就同文件）。
      const existing = database.prepare(`select part, rows, file_ref from ${calendarRevisionCompactionPolicy.archiveTable}
        where month = ? and payload_hash = ? order by part asc limit 1`).get(month.month, hash) as
        { part: number; rows: number; file_ref: string } | undefined
      if (existing) {
        const readBack = io.readBytes({ directory: input.directory, fileRef: existing.file_ref, expectedHash: hash })
        if (readBack.state !== 'found') {
          return failed(plan, input, { month: month.month, reason: 'archive-verify-failed', detail: readBack.state })
        }
        if (existing.rows !== rows.length || decodedLineCount(readBack.bytes, existing.file_ref) !== rows.length) {
          return failed(plan, input, { month: month.month, reason: 'row-count-mismatch',
            detail: `${existing.rows}/${rows.length}` })
        }
        for (const row of rows) archivedPerCell.set(cellOf(row), (archivedPerCell.get(cellOf(row)) ?? 0) + 1)
        archived.push({ month: month.month, part: existing.part, fileRef: existing.file_ref, rows: rows.length,
          bytes: Buffer.byteLength(body, 'utf8'), storedBytes: readBack.bytes.byteLength, reused: true })
        continue
      }

      temporarySequence += 1
      const written = io.writeBytes({ directory: input.directory, bytes: compressed, expectedHash: hash,
        temporarySequence, extension: 'gz' })
      if (written.state === 'failed') {
        return failed(plan, input, { month: month.month, reason: 'archive-write-failed', detail: written.reason })
      }
      const readBack = io.readBytes({ directory: input.directory, fileRef: written.fileRef, expectedHash: hash })
      if (readBack.state !== 'found') {
        return failed(plan, input, { month: month.month, reason: 'archive-verify-failed', detail: readBack.state })
      }
      const decodedLines = decodedLineCount(readBack.bytes, written.fileRef)
      if (decodedLines !== rows.length) {
        return failed(plan, input, { month: month.month, reason: 'row-count-mismatch',
          detail: `${decodedLines}/${rows.length}` })
      }
      for (const row of rows) archivedPerCell.set(cellOf(row), (archivedPerCell.get(cellOf(row)) ?? 0) + 1)
      pendingIndex.push({ month: month.month, part: nextPart, hash, fileRef: written.fileRef, rows: rows.length,
        bytes: Buffer.byteLength(body, 'utf8'), storedBytes: compressed.byteLength })
      archived.push({ month: month.month, part: nextPart, fileRef: written.fileRef, rows: rows.length,
        bytes: Buffer.byteLength(body, 'utf8'), storedBytes: compressed.byteLength, reused: false })
      nextPart += 1
    }
  }

  const archivedRows = archived.reduce((sum, entry) => sum + entry.rows, 0)
  if (archivedRows !== plan.deleteRows) {
    return failed(plan, input, { month: plan.months[0]?.month ?? '', reason: 'row-count-mismatch',
      detail: `${archivedRows}/${plan.deleteRows}` })
  }

  // 逐格对账：归档 + 保留 = 原数。索引写入、对账、删除**同一个事务**，任何一步抛都整体回滚。
  const keepPerCell = new Map<string, number>()
  for (const row of database.prepare(`select ${CELL_COLUMNS.map((column) => `t.${column}`).join(', ')}, count(*) n
      from ${TABLE} t join temp.${KEEP_TABLE} k on k.rowid = t.rowid group by ${CELL_COLUMNS.join(', ')}`).all() as Row[]) {
    keepPerCell.set(cellOf(row), Number(row.n))
  }
  const originalPerCell = new Map<string, number>()
  for (const row of database.prepare(`select ${CELL_COLUMNS.join(', ')}, count(*) n from ${TABLE}
      group by ${CELL_COLUMNS.join(', ')}`).all() as Row[]) {
    originalPerCell.set(cellOf(row), Number(row.n))
  }

  database.exec('begin immediate')
  try {
    for (const entry of pendingIndex) {
      database.prepare(`insert into ${calendarRevisionCompactionPolicy.archiveTable}
        (month, part, payload_hash, file_ref, rows, bytes, archived_at, last_observed_at, codec, stored_bytes)
        values (?,?,?,?,?,?,?,?,'gzip',?)`).run(entry.month, entry.part, entry.hash, entry.fileRef, entry.rows,
        entry.bytes, new Date().toISOString(), latestObservedAt(database, entry.month), entry.storedBytes)
    }
    const cellsInPlan = new Set([...originalPerCell.keys(), ...archivedPerCell.keys(), ...keepPerCell.keys()])
    for (const cell of cellsInPlan) {
      if ((originalPerCell.get(cell) ?? 0) !== (keepPerCell.get(cell) ?? 0) + (archivedPerCell.get(cell) ?? 0)) {
        throw new CompactionAborted('reconcile-mismatch', cell)
      }
    }
    const deleted = Number(database.prepare(`delete from ${TABLE}
      where rowid in (select rowid from temp.${DELETE_TABLE})`).run().changes)
    if (deleted !== plan.deleteRows) throw new CompactionAborted('delete-count-mismatch', `${deleted}/${plan.deleteRows}`)
    database.exec('commit')
    const rowsAfter = count(database, `select count(*) n from ${TABLE}`)
    input.log?.('info', 'calendar.revisions-compacted',
      { total: plan.totalRows, archived: archivedRows, deleted, rowsAfter, cells: plan.cells })
    return Object.freeze({
      totalRows: plan.totalRows, keepRows: plan.keepRows, archived: Object.freeze(archived), deleted,
      rowsAfter, cells: plan.cells, conflicts: plan.conflicts
    })
  } catch (error) {
    database.exec('rollback')
    if (error instanceof CompactionAborted) {
      return failed(plan, input, { month: plan.months[0]?.month ?? '', reason: error.reason, detail: error.detail })
    }
    return failed(plan, input, { month: plan.months[0]?.month ?? '', reason: 'index-write-failed',
      detail: error instanceof Error ? error.message : 'threw' })
  }
}

/** 解压后有多少行；解不开就是 0（调用方按行数不符处理，不会带着坏载荷往下删）。 */
function decodedLineCount(bytes: Buffer, fileRef: string): number {
  if (!fileRef.endsWith('.gz')) return bytes.toString('utf8').split('\n').length
  try {
    return gunzipSync(bytes).toString('utf8').split('\n').length
  } catch {
    return 0
  }
}

class CompactionAborted extends Error {
  constructor(readonly reason: 'reconcile-mismatch' | 'delete-count-mismatch', readonly detail: string) {
    super(`${reason}: ${detail}`)
    this.name = 'CompactionAborted'
  }
}

function latestObservedAt(database: DatabaseSync, month: string): string {
  const row = database.prepare(`select max(observed_at) at from ${TABLE} where substr(observed_at, 1, 7) = ?`)
    .get(month) as { at: string | null }
  if (row.at !== null) return row.at
  const archivedMax = database.prepare(`select max(last_observed_at) at from ${calendarRevisionCompactionPolicy.archiveTable}
    where month = ?`).get(month) as { at: string | null }
  return archivedMax.at ?? ''
}

function failed(
  plan: CalendarRevisionCompactionPlan,
  input: Readonly<{ log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void }>,
  failure: CalendarRevisionCompactionFailure
): CalendarRevisionCompactionReport {
  input.log?.('warn', 'calendar.revisions-compacted', { deleted: 0, failed: failure.reason, month: failure.month,
    ...(failure.detail === undefined ? {} : { detail: failure.detail }) })
  return Object.freeze({
    totalRows: plan.totalRows, keepRows: plan.keepRows, archived: Object.freeze([]), deleted: 0,
    rowsAfter: plan.totalRows, cells: plan.cells, conflicts: plan.conflicts, failed: Object.freeze(failure)
  })
}
