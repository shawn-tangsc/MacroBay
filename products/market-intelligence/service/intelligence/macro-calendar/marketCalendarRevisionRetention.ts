import { createHash } from 'node:crypto'

import type { DatabaseSync } from 'node:sqlite'

import { gunzipSync } from 'node:zlib'
import { payloadHash, readPayload, readPayloadBytes, writeVerifiedPayload,
  type ReadPayloadBytesResult, type ReadPayloadResult,
  type WriteVerifiedPayloadResult } from '../storage/contentAddressedPayloads'

/**
 * **日历值修订表的保留与归档**（用户 2026-12-09 拍板：日历不该保留那么长时间；Chief 定口径）。
 *
 * 三条边界：
 * 1. **先归档、验过再删**。归档走现有内容寻址原语（`writeVerifiedPayload`，读回校验 hash 与字节数），
 *    不新造文件格式；索引另起一张小表，不往热表塞归档标记。
 * 2. **每格永远保留最新 1 条**：按 `(country, metric, period, field, provider)` 取 `observed_at` 最大的一条，
 *    它无论多老都不归档——「这一格现在是什么」必须一直算得出来。
 * 3. **归档任何一步失败 → 这一轮一条都不删**，记具名原因，下次重试。删是最后一步，且分批（批 500、
 *    最多 20 批、批间让出事件循环），删不完记 `remaining`。
 */
export const calendarRevisionRetentionPolicy = Object.freeze({
  /**
   * 热数据窗口：**90 天为默认**。⚠️ 用户 2026-12-09 改口：窗口口径作废，存量压缩改由存储缓存
   * 按「每格最新 + 真变化」做；本模块只保留归档机制（可被复用），不再挂定时删除。
   */
  hotWindowDays: 90,
  /** 一次删多少行。 */
  batchSize: 500,
  /** 一轮最多删几批（20 × 500 = 1 万行）：把删除摊到多轮，启动不被按住。 */
  maximumBatches: 20,
  /**
   * 单个载荷最多行数。正常一个月一个载荷（`yyyy-MM.jsonl`）；超过它按顺序拆 part
   * （`yyyy-MM` 的 part 0/1/…），否则一个月的积压会撞上字符串/内存上限，失败时又得整月重来。
   */
  maximumRowsPerPayload: 200_000,
  /** 一轮最多归档几个月的积压：剩下的下一轮继续（归档比删除重，不能一口气跑完所有积压）。 */
  maximumMonthsPerRun: 3,
  archiveTable: 'mi_calendar_value_revision_archives',
  events: Object.freeze({
    archived: 'calendar.revisions-archived',
    retention: 'calendar.revisions-retention'
  })
})

export type CalendarRevisionArchiveDeps = Readonly<{
  /** 内容寻址目录：与现有载荷同根（`<dataDir>/macro-calendar-evidence`）。 */
  directory: string
  now?: Date
  /** 手动补跑/用例可改批次预算；缺省取策略常量（一轮 500 × 20 批）。 */
  batchSize?: number
  maximumBatches?: number
  log?: (level: 'info' | 'warn' | 'error', event: string, fields?: Record<string, unknown>) => void
}>

export type CalendarRevisionRetentionFailure = Readonly<{
  month: string
  reason: 'archive-write-failed' | 'archive-verify-failed' | 'row-count-mismatch' | 'index-write-failed'
  detail?: string
}>

export type CalendarRevisionRetentionReport = Readonly<{
  /** 本轮写进归档的载荷（一个自然月一条，超限时同月多 part）。 */
  archived: readonly Readonly<{ month: string; part: number; rows: number; bytes: number }>[]
  deleted: number
  rounds: number
  /** 预算用完时还有多少条该删没删；没有积压就不带这个键。 */
  remaining?: number
  /** 归档/校验/索引任一步失败：这一轮一条都没删。 */
  failed?: CalendarRevisionRetentionFailure
}>

const TABLE = 'mi_calendar_value_revisions'

export function ensureCalendarRevisionArchiveTable(database: DatabaseSync): void {
  database.exec(`create table if not exists ${calendarRevisionRetentionPolicy.archiveTable} (
    month text not null, part integer not null default 0,
    payload_hash text not null, file_ref text not null,
    rows integer not null, bytes integer not null,
    archived_at text not null, last_observed_at text not null,
    primary key(month, part))`)
  /**
   * 编码与**压缩后字节数**（Chief 2026-12-09）：老库没有这两列，追加可空、幂等；
   * `codec` 缺省按 `none` 读（老载荷是未压缩的 UTF-8 正文），`stored_bytes` 为空时按 `bytes` 算。
   * `bytes` 一列的口径**不变**：仍然是解压后的明文字节数，报表与回放都按它。
   */
  const columns = database.prepare(`select name from pragma_table_info('${calendarRevisionRetentionPolicy.archiveTable}')`)
    .all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'codec')) {
    database.exec(`alter table ${calendarRevisionRetentionPolicy.archiveTable} add column codec text not null default 'none'`)
  }
  if (!columns.some((column) => column.name === 'stored_bytes')) {
    database.exec(`alter table ${calendarRevisionRetentionPolicy.archiveTable} add column stored_bytes integer`)
  }
}

/**
 * **「每格最新一条」的判据**：同一 (国家, 码, 期次, 测度, 来源) 里 `observed_at` 最大的一条。
 *
 * 实现：每轮先按格聚合出一张**临时表**（5 列 + max(observed_at)），再拿它做反连接。
 * 不写成每行一条相关子查询：真库 177 万行时那会变成 177 万次索引查找，启动就被按住。
 * 同一格出现并列最大（同一 `observed_at` 的两条，源重发）时**两条都留**——多留一行无害，
 * 删错一行就再也算不出「这一格现在是什么」。
 */
const CELL_LATEST_TABLE = 'calendar_revision_cell_latest'

function rebuildCellLatest(database: DatabaseSync): void {
  database.exec(`drop table if exists temp.${CELL_LATEST_TABLE}`)
  database.exec(`create temp table ${CELL_LATEST_TABLE} (
    country_code text not null, metric_key text not null, period_key text not null,
    field text not null, provider_id text not null, observed_at text not null,
    primary key(country_code, metric_key, period_key, field, provider_id))`)
  database.exec(`insert into ${CELL_LATEST_TABLE}
    select country_code, metric_key, period_key, field, provider_id, max(observed_at)
      from ${TABLE} group by country_code, metric_key, period_key, field, provider_id`)
}

/** 该归档的判据：比窗口老，且不是这一格的最新那条。 */
function archivableWhere(cutoff: string): Readonly<{ sql: string; params: readonly string[] }> {
  return {
    sql: `t.observed_at < ? and not exists (
      select 1 from ${CELL_LATEST_TABLE} c
       where c.country_code = t.country_code and c.metric_key = t.metric_key
         and c.period_key = t.period_key and c.field = t.field and c.provider_id = t.provider_id
         and c.observed_at = t.observed_at)`,
    params: [cutoff]
  }
}

const cutoffFor = (now: Date, hotWindowDays = calendarRevisionRetentionPolicy.hotWindowDays): string =>
  new Date(now.getTime() - hotWindowDays * 24 * 60 * 60_000).toISOString()

type RevisionRow = Readonly<Record<string, unknown>>

/** 一条修订原样成一行（字段顺序固定在写处，读回归档时不必猜）。 */
function toJsonLine(row: RevisionRow): string {
  return JSON.stringify({
    countryCode: row.country_code, metricKey: row.metric_key, periodKey: row.period_key,
    firstScheduledDate: row.first_scheduled_date, field: row.field,
    valueBefore: row.value_before, valueAfter: row.value_after, decision: row.decision,
    providerId: row.provider_id, sourceEventId: row.source_event_id, parserVersion: row.parser_version,
    observedAt: row.observed_at, incomingHash: row.incoming_hash,
    ...(row.raw_record_id === null ? {} : { rawRecordId: row.raw_record_id }),
    ...(row.conflict_with_provider_id === null ? {} : { conflictWithProviderId: row.conflict_with_provider_id }),
    ...(row.conflict_with_source_event_id === null ? {} : { conflictWithSourceEventId: row.conflict_with_source_event_id })
  })
}

export type CalendarRevisionArchiveIo = Readonly<{
  write: (input: Readonly<{ directory: string; body: string; expectedHash: string; temporarySequence: number }>) =>
    WriteVerifiedPayloadResult
  read: (input: Readonly<{ directory: string; fileRef: string; expectedHash?: string }>) => ReadPayloadResult
  /** 读原始字节：压缩载荷（`.gz`）先读字节再解压。缺省实现走同一份内容寻址原语。 */
  readBytes?: (input: Readonly<{ directory: string; fileRef: string; expectedHash?: string }>) =>
    ReadPayloadBytesResult
}>

const defaultIo: CalendarRevisionArchiveIo = { write: writeVerifiedPayload, read: readPayload,
  readBytes: readPayloadBytes }

/**
 * 归档 + 分批删除。**失败一步都不删**：归档载荷、读回校验、记索引三件都成功之后，才开始删热表。
 */
export async function runCalendarRevisionRetention(
  database: DatabaseSync,
  input: CalendarRevisionArchiveDeps & Readonly<{ io?: CalendarRevisionArchiveIo }>
): Promise<CalendarRevisionRetentionReport> {
  ensureCalendarRevisionArchiveTable(database)
  const io = input.io ?? defaultIo
  const now = input.now ?? new Date()
  const batchSize = input.batchSize ?? calendarRevisionRetentionPolicy.batchSize
  const maximumBatches = input.maximumBatches ?? calendarRevisionRetentionPolicy.maximumBatches
  const cutoff = cutoffFor(now)
  const where = archivableWhere(cutoff)
  // **先问一句「有没有比窗口更老的」**：没有就直接返回（真库今天 177 万行全在 20 天内，
  // 每天那一次不能被 177 万行的聚合按住）。只有确实有积压时才建临时表、按格聚合。
  const oldest = (database.prepare(`select min(observed_at) oldest from ${TABLE}`).get() as
    { oldest: string | null }).oldest
  if (oldest === null || oldest >= cutoff) {
    input.log?.('info', calendarRevisionRetentionPolicy.events.retention, { deleted: 0, rounds: 0 })
    return Object.freeze({ archived: Object.freeze([]), deleted: 0, rounds: 0 })
  }
  rebuildCellLatest(database)
  const backlog = database.prepare(`select substr(t.observed_at, 1, 7) month, count(*) rows,
      max(t.observed_at) latest from ${TABLE} t where ${where.sql} group by month order by month asc`)
    .all(...where.params) as Array<{ month: string; rows: number; latest: string }>
  const archived: Array<{ month: string; part: number; rows: number; bytes: number }> = []
  let temporarySequence = 0
  for (const month of backlog.slice(0, calendarRevisionRetentionPolicy.maximumMonthsPerRun)) {
    const parts = Math.max(1, Math.ceil(month.rows / calendarRevisionRetentionPolicy.maximumRowsPerPayload))
    for (let part = 0; part < parts; part += 1) {
      const offset = part * calendarRevisionRetentionPolicy.maximumRowsPerPayload
      const rows = database.prepare(`select t.rowid, t.* from ${TABLE} t where ${where.sql}
          and substr(t.observed_at, 1, 7) = ? order by t.rowid limit ? offset ?`)
        .all(...where.params, month.month,
          calendarRevisionRetentionPolicy.maximumRowsPerPayload, offset) as RevisionRow[]
      if (rows.length === 0) continue
      const body = rows.map(toJsonLine).join('\n')
      const expectedHash = payloadHash(body)
      temporarySequence += 1
      const written = io.write({ directory: input.directory, body, expectedHash, temporarySequence })
      if (written.state === 'failed') {
        return failure(input, { month: month.month, reason: 'archive-write-failed', detail: written.reason })
      }
      // **读回校验**：文件在、hash 对、行数对。行数不符不删——那说明这一份归档不完整。
      const readBack = io.read({ directory: input.directory, fileRef: written.fileRef, expectedHash })
      if (readBack.state !== 'found') {
        return failure(input, { month: month.month, reason: 'archive-verify-failed', detail: readBack.state })
      }
      const lines = readBack.body === '' ? [] : readBack.body.split('\n')
      if (lines.length !== rows.length) {
        return failure(input, { month: month.month, reason: 'row-count-mismatch',
          detail: `${lines.length}/${rows.length}` })
      }
      try {
        database.prepare(`insert or replace into ${calendarRevisionRetentionPolicy.archiveTable}
          (month, part, payload_hash, file_ref, rows, bytes, archived_at, last_observed_at)
          values (?,?,?,?,?,?,?,?)`).run(month.month, part, expectedHash, written.fileRef, rows.length,
          Buffer.byteLength(body, 'utf8'), now.toISOString(), month.latest)
      } catch (error) {
        return failure(input, { month: month.month, reason: 'index-write-failed',
          detail: error instanceof Error ? error.message : 'threw' })
      }
      archived.push({ month: month.month, part, rows: rows.length, bytes: Buffer.byteLength(body, 'utf8') })
      input.log?.('info', calendarRevisionRetentionPolicy.events.archived,
        { month: month.month, part, rows: rows.length, bytes: Buffer.byteLength(body, 'utf8') })
    }
  }
  if (archived.length === 0) {
    input.log?.('info', calendarRevisionRetentionPolicy.events.retention, { deleted: 0, rounds: 0 })
    return Object.freeze({ archived: Object.freeze([]), deleted: 0, rounds: 0 })
  }
  // 只删**这一轮已经归档并验过**的月份；其余积压留给下一轮。
  const archivedMonths = [...new Set(archived.map((entry) => entry.month))]
  const monthFilter = archivedMonths.map(() => '?').join(',')
  const total = (database.prepare(`select count(*) n from ${TABLE} t where ${where.sql}
      and substr(t.observed_at, 1, 7) in (${monthFilter})`).get(...where.params, ...archivedMonths) as { n: number }).n
  let deleted = 0
  let rounds = 0
  while (rounds < maximumBatches && deleted < total) {
    const changes = database.prepare(`delete from ${TABLE} where rowid in (
        select t.rowid from ${TABLE} t where ${where.sql} and substr(t.observed_at, 1, 7) in (${monthFilter})
        limit ?)`).run(...where.params, ...archivedMonths, batchSize).changes
    deleted += Number(changes)
    rounds += 1
    if (Number(changes) === 0) break
    // 批间让出事件循环：一轮 20 批不能把主进程按住。
    await new Promise<void>((resolve) => setImmediate(resolve))
  }
  const remaining = total - deleted
  input.log?.('info', calendarRevisionRetentionPolicy.events.retention,
    { deleted, rounds, ...(remaining > 0 ? { remaining } : {}) })
  return Object.freeze({
    archived: Object.freeze(archived), deleted, rounds, ...(remaining > 0 ? { remaining } : {})
  })
}

function failure(input: CalendarRevisionArchiveDeps, failed: CalendarRevisionRetentionFailure):
CalendarRevisionRetentionReport {
  input.log?.('warn', calendarRevisionRetentionPolicy.events.retention,
    { deleted: 0, rounds: 0, failed: failed.reason, month: failed.month,
      ...(failed.detail === undefined ? {} : { detail: failed.detail }) })
  return Object.freeze({ archived: Object.freeze([]), deleted: 0, rounds: 0, failed: Object.freeze(failed) })
}

/**
 * **怎么读回归档**（归档了就要能取回，否则等于删除）：按月读出全部 part，按归档顺序拼回。
 *
 * 命令行等价物（主进程之外核对）：
 * `sqlite3 <calendar.sqlite> "select file_ref from mi_calendar_value_revision_archives where month='2026-11' order by part"`
 * 再把每个 `<file_ref>` 从归档目录读出来，逐行 JSON 解析。
 */
export function readArchivedRevisions(database: DatabaseSync, input: Readonly<{
  directory: string
  month: string
  io?: Pick<CalendarRevisionArchiveIo, 'read' | 'readBytes'>
}>): Readonly<{ state: 'found'; rows: readonly unknown[] }> | Readonly<{ state: 'missing' }>
  | Readonly<{ state: 'corrupt'; reason: string }> {
  const io = input.io ?? defaultIo
  let parts: Array<{ file_ref: string; payload_hash: string; rows: number; codec: string | null }>
  try {
    parts = database.prepare(`select file_ref, payload_hash, rows, codec from
      ${calendarRevisionRetentionPolicy.archiveTable} where month = ? order by part asc`)
      .all(input.month) as typeof parts
  } catch {
    return Object.freeze({ state: 'missing' as const })
  }
  if (parts.length === 0) return Object.freeze({ state: 'missing' as const })
  const rows: unknown[] = []
  for (const part of parts) {
    // 编码以索引为准；老库里 `codec` 为空或 `none` → 未压缩正文（`.bin`）。
    const codec = part.codec ?? (part.file_ref.endsWith('.gz') ? 'gzip' : 'none')
    let body: string
    if (codec === 'gzip') {
      const bytes = (io.readBytes ?? readPayloadBytes)({
        directory: input.directory, fileRef: part.file_ref, expectedHash: part.payload_hash
      })
      if (bytes.state !== 'found') return Object.freeze({ state: 'corrupt' as const, reason: bytes.state })
      try {
        body = gunzipSync(bytes.bytes).toString('utf8')
      } catch {
        return Object.freeze({ state: 'corrupt' as const, reason: 'gzip-invalid' })
      }
    } else {
      const read = io.read({ directory: input.directory, fileRef: part.file_ref, expectedHash: part.payload_hash })
      if (read.state !== 'found') return Object.freeze({ state: 'corrupt' as const, reason: read.state })
      body = read.body
    }
    const lines = body === '' ? [] : body.split('\n')
    if (lines.length !== part.rows) return Object.freeze({ state: 'corrupt' as const, reason: 'row-count-mismatch' })
    for (const line of lines) {
      try { rows.push(JSON.parse(line)) } catch { return Object.freeze({ state: 'corrupt' as const, reason: 'line-invalid' }) }
    }
  }
  return Object.freeze({ state: 'found' as const, rows: Object.freeze(rows) })
}

/** 归档载荷里的行数与字节（报表用；不读文件）。 */
export function inspectCalendarRevisionArchives(database: DatabaseSync): Readonly<{
  payloads: number; rows: number; bytes: number; months: number
}> {
  ensureCalendarRevisionArchiveTable(database)
  const row = database.prepare(`select count(*) payloads, coalesce(sum(rows),0) rows,
    coalesce(sum(bytes),0) bytes, count(distinct month) months from ${calendarRevisionRetentionPolicy.archiveTable}`)
    .get() as { payloads: number; rows: number; bytes: number; months: number }
  return Object.freeze(row)
}
