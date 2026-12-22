import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'

import { calendarStandardTablePolicy } from './marketCalendarStandardTable'

/**
 * **来源审计：值修订表**（用户 2026-11-19，31 号文档 §3）。
 *
 * 回答「谁在什么时候把这一格从 A 改成 B，或者拒绝改」。边界：
 * - **审计不是值**：它不决定任何一格显示什么，也不进任何取值链；
 * - **没变化不写**：`value_before === value_after` 且 `decision='write'` 不落行（否则全量重写会把表写爆）；
 * - **拒绝覆盖要写**：`keep:*` 是最需要证据的决定——「为什么这一格没变」比「它变了」更难查。
 *
 * `decision` 是闭集，且**永远不许出现优先级语义**（来源同权后谁后到谁写是唯一规则）。
 */
export const calendarValueRevisionPolicy = Object.freeze({
  table: 'mi_calendar_value_revisions',
  /**
   * 闭集。前四个是**合并决定**（值写没写、为什么没写）；最后一个是**冲突标记**，
   * 只由跨源冲突审计写（`marketCalendarCrossSourceConflictAudit.ts`），不参与取值，
   * 也不进「数值修订」读口——把它当合并决定读，读者会看到一条 `value_after=null` 的假修订。
   */
  decisions: Object.freeze(['write', 'keep:absent-in-source', 'keep:placeholder-zero',
    'keep:zero-does-not-overwrite', 'conflict:cross-source'] as const)
})

export type CalendarMergeDecision = typeof calendarValueRevisionPolicy.decisions[number]
export type CalendarValueField = 'actual' | 'previous' | 'consensus'

export type CalendarValueRevisionInput = Readonly<{
  countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string
  field: CalendarValueField; valueBefore: string | null; valueAfter: string | null
  decision: CalendarMergeDecision; providerId: string; sourceEventId: string; parserVersion: string
  observedAt: string; incomingHash: string; rawRecordId?: string
  /** 冲突标记专用：这一行指认的**对方**来源；合并决定不写这两列（absence 即「不是冲突」）。 */
  conflictWithProviderId?: string
  conflictWithSourceEventId?: string
}>

/** 冲突决定不是合并决定：读口、守卫与可靠性计数都按这一处判，别在调用点各写一遍。 */
export const crossSourceConflictDecision = 'conflict:cross-source' as const

export function ensureCalendarValueRevisionTable(database: DatabaseSync): void {
  database.exec(`create table if not exists ${calendarValueRevisionPolicy.table} (
    country_code text not null, metric_key text not null, period_key text not null,
    first_scheduled_date text not null, field text not null,
    value_before text, value_after text, decision text not null,
    provider_id text not null, source_event_id text not null, parser_version text not null,
    observed_at text not null, incoming_hash text not null, raw_record_id text,
    -- 最后一次仍然看到这个值的时间（2026-12-09）：同一状态重复采集只推进这一列，不新增行。
    last_seen_at text,
    primary key(country_code, metric_key, period_key, first_scheduled_date, field, observed_at, provider_id))`)
  /**
   * 冲突互指的两列（Chief 2026-11-21）：**追加可空列、幂等**，与标准表 `source_release_id` 同款。
   * 不加显式版本标记——`mi_macro_calendar_migrations` 是数据迁移标记，加列本身幂等。
   */
  const columns = database.prepare(`select name from pragma_table_info('${calendarValueRevisionPolicy.table}')`)
    .all() as Array<{ name: string }>
  if (!columns.some((column) => column.name === 'conflict_with_provider_id')) {
    database.exec(`alter table ${calendarValueRevisionPolicy.table} add column conflict_with_provider_id text`)
  }
  if (!columns.some((column) => column.name === 'conflict_with_source_event_id')) {
    database.exec(`alter table ${calendarValueRevisionPolicy.table} add column conflict_with_source_event_id text`)
  }
  /**
   * **`observed_at` 上的索引**（Chief 2026-12-10）：整表 count 要 4 秒（实测 177 万行），
   * 而清点改成增量之后只剩两个查询——`max(observed_at)` 和「水位之后有多少行」。
   * 没有这个索引，这两个查询和 count(*) 一样要全表扫；有了它分别是 0.06ms / 0.05ms。
   * `create index if not exists` 幂等：老库第一次启动建一次（1.77 万行量级约 2 秒），之后不再建。
   */
  database.exec(`create index if not exists mi_calendar_value_revisions_observed_at
    on ${calendarValueRevisionPolicy.table} (observed_at)`)
  if (!columns.some((column) => column.name === 'last_seen_at')) {
    database.exec(`alter table ${calendarValueRevisionPolicy.table} add column last_seen_at text`)
    // 老行没有这一列：把已观测到的那一刻当「最后看到」，不猜别的时刻。
    database.exec(`update ${calendarValueRevisionPolicy.table} set last_seen_at = observed_at where last_seen_at is null`)
  }
}

/** 本次 incoming values 的 sha256（键排序后序列化）：重放时能一眼认出「同一笔」。 */
export function hashIncomingValues(values: Readonly<Record<string, string | undefined>>): string {
  const canonical = Object.keys(values).sort().map((key) => [key, values[key] ?? null])
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex')
}

/**
 * 写一行审计。返回这一行是否真的**新增**了。
 *
 * **「没有变化」不是一次修订**（Chief 2026-12-09）：同一格上一条修订的 `value_after` 与 `decision`
 * 都没变 → 不插新行，只把那条的 `last_seen_at` 推到这一刻。这张表记的是「值变了」，
 * 不是「又轮询了一次」——否则每一轮回放都给同一格加一行（真库存量 98.9% 是这么来的）。
 *
 * `conflict:cross-source` 不参与去重：冲突是审计事实，每次冲突都要留痕（62 行那类）。
 */
export function recordCalendarValueRevision(database: DatabaseSync, input: CalendarValueRevisionInput): boolean {
  ensureCalendarValueRevisionTable(database)
  if (input.decision !== crossSourceConflictDecision) {
    const last = database.prepare(`select rowid, value_after, decision from ${calendarValueRevisionPolicy.table}
      where country_code = ? and metric_key = ? and period_key = ? and field = ? and provider_id = ?
      order by observed_at desc, rowid desc limit 1`).get(
      input.countryCode, input.metricKey, input.periodKey, input.field, input.providerId) as
      { rowid: number; value_after: string | null; decision: string } | undefined
    if (last !== undefined && last.value_after === (input.valueAfter ?? null) && last.decision === input.decision) {
      database.prepare(`update ${calendarValueRevisionPolicy.table} set last_seen_at = ? where rowid = ?`)
        .run(input.observedAt, last.rowid)
      return false
    }
  }
  // 值没变、但这一格还没有上一条修订可推进：不是一次修订，不留行（老规则，保留）。
  if (input.decision === 'write' && input.valueBefore === input.valueAfter) return false
  const result = database.prepare(`insert or ignore into ${calendarValueRevisionPolicy.table}
    (country_code, metric_key, period_key, first_scheduled_date, field, value_before, value_after, decision,
     provider_id, source_event_id, parser_version, observed_at, incoming_hash, raw_record_id,
     conflict_with_provider_id, conflict_with_source_event_id, last_seen_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
    input.countryCode, input.metricKey, input.periodKey, input.firstScheduledDate, input.field,
    input.valueBefore, input.valueAfter, input.decision, input.providerId, input.sourceEventId,
    input.parserVersion, input.observedAt, input.incomingHash, input.rawRecordId ?? null,
    input.conflictWithProviderId ?? null, input.conflictWithSourceEventId ?? null, input.observedAt)
  return Number(result.changes) > 0
}

/**
 * 详情并列行的读数：**只服务「来源 / 更新于」，不参与取值**。
 * 「更新于」只取 `decision='write'` 的最后一行——`keep:*` 是拒绝覆盖的证据，值并没有更新。
 */
export function readCalendarValueRevisions(
  database: DatabaseSync,
  key: Readonly<{ countryCode: string; metricKey: string; periodKey: string; firstScheduledDate: string }>
): Readonly<{
  state: 'recorded' | 'not-recorded' | 'unreadable'
  /** 按字段分组的并列条目（同 field 的多次变更按时间倒序）。 */
  byField: Readonly<Partial<Record<CalendarValueField, readonly Readonly<{ valueBefore: string | null
    valueAfter: string | null; decision: CalendarMergeDecision; providerId: string; observedAt: string }>[]>>>
  revisions: readonly Readonly<{ field: string; valueBefore: string | null; valueAfter: string | null
    decision: CalendarMergeDecision; providerId: string; observedAt: string }>[]
  updatedAt: string | null
  latestWriteProviderId: string | null
  /** `state='unreadable'` 时的原因（读库失败 ≠ 没有记录）。 */
  reason?: string
}> {
  /**
   * **「没有审计记录」与「读不到」必须分开**（用户 2026-11-20）：前者是历史期次（显示「未记录」），
   * 后者是错误态（带重试），两者都返回空数组就是把读失败画成「没有」。
   */
  let rows: Array<{ field: string; value_before: string | null; value_after: string | null
    decision: CalendarMergeDecision; provider_id: string; observed_at: string }>
  try {
    const exists = database.prepare(`select 1 from sqlite_master where type='table' and name=?`)
      .get(calendarValueRevisionPolicy.table)
    if (exists === undefined) {
      return { state: 'not-recorded', byField: {}, revisions: [], updatedAt: null, latestWriteProviderId: null }
    }
    rows = database.prepare(`select field, value_before, value_after, decision, provider_id, observed_at
      from ${calendarValueRevisionPolicy.table}
      where country_code=? and metric_key=? and period_key=? and first_scheduled_date=?
        and decision <> ?
      order by observed_at desc`).all(key.countryCode, key.metricKey, key.periodKey, key.firstScheduledDate,
      crossSourceConflictDecision) as typeof rows
  } catch (error) {
    return { state: 'unreadable', byField: {}, revisions: [], updatedAt: null, latestWriteProviderId: null,
      reason: (error as Error)?.message ?? 'unknown' }
  }
  if (rows.length === 0) {
    return { state: 'not-recorded', byField: {}, revisions: [], updatedAt: null, latestWriteProviderId: null }
  }
  const byField: Partial<Record<CalendarValueField, Array<{ valueBefore: string | null; valueAfter: string | null
    decision: CalendarMergeDecision; providerId: string; observedAt: string }>>> = {}
  for (const row of rows) {
    const entry = { valueBefore: row.value_before, valueAfter: row.value_after, decision: row.decision,
      providerId: row.provider_id, observedAt: row.observed_at }
    ;(byField[row.field as CalendarValueField] ??= []).push(entry)
  }
  const latestWrite = rows.find((row) => row.decision === 'write')
  return {
    state: 'recorded',
    byField,
    revisions: rows.map((row) => ({ field: row.field, valueBefore: row.value_before, valueAfter: row.value_after,
      decision: row.decision, providerId: row.provider_id, observedAt: row.observed_at })),
    updatedAt: latestWrite?.observed_at ?? null,
    latestWriteProviderId: latestWrite?.provider_id ?? null
  }
}

/**
 * 值修订表清点的结论（Chief 2026-12-10 增量口径）。
 *
 * `rows` 恒为**全表条数**（读者看到的那一句「这张表有多大」），`mode` 说明这一次是怎么得到的：
 * 整表 `count(*)`，还是「上次条数 + 水位之后的新行」。
 */
export type CalendarValueRevisionInventory = Readonly<{
  rows: number
  latestObservedAt: string | null
  mode: 'full' | 'incremental'
  /** 增量时用的水位（不含）；整表数为 `null`。 */
  since: string | null
  /** 这一次真正新增的条数（整表数时等于 `rows`）。 */
  newRows: number
}>

const canonicalInventoryInstant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

/**
 * 盘点第 7 项（用户 2026-11-20）：这张表随每次改值增长，**必须可见**——条数 + 最近一条时刻。
 *
 * 177 万行整表 `count(*)` 要两秒多，而它只是启动时的一句账（Chief 2026-12-10）。给了上一次的
 * 结论（`previous`）就只数**水位之后的新行**，把上次条数加上去；没给、或水位不可信（不是规范
 * 瞬时、比库里的最新一条还新）就回到整表数——慢一秒，但账一定是真的。
 */
export function inspectCalendarValueRevisions(database: DatabaseSync, options: Readonly<{
  previous?: Readonly<{ rows: number; latestObservedAt: string | null }> | undefined
}> = {}): CalendarValueRevisionInventory {
  try {
    const exists = database.prepare(`select 1 from sqlite_master where type='table' and name=?`)
      .get(calendarValueRevisionPolicy.table)
    if (exists === undefined) return { rows: 0, latestObservedAt: null, mode: 'full', since: null, newRows: 0 }
    /** 整表 count（慢，4 秒级）：只在**没有水位**时才跑。 */
    const countAll = (): Readonly<{ rows: number; latestObservedAt: string | null }> => {
      const row = database.prepare(`select count(*) as n, max(observed_at) as latest
        from ${calendarValueRevisionPolicy.table}`).get() as { n: number; latest: string | null }
      return { rows: Number(row.n), latestObservedAt: row.latest }
    }
    const previous = options.previous
    const since = previous?.latestObservedAt ?? null
    if (previous === undefined || since === null || !canonicalInventoryInstant.test(since)) {
      const all = countAll()
      return { rows: all.rows, latestObservedAt: all.latestObservedAt, mode: 'full', since: null, newRows: all.rows }
    }
    /**
     * **增量这一支不许再跑整表 count**（否则省了个寂寞）：先取最新一条（有索引，毫秒级），
     * 只有它比水位还旧（库被换过/清过）才回到整表数——增量算出来的账会偏小，宁可慢一次。
     */
    const latest = (database.prepare(`select max(observed_at) as latest
      from ${calendarValueRevisionPolicy.table}`).get() as { latest: string | null }).latest
    if (latest === null || latest < since) {
      const all = countAll()
      return { rows: all.rows, latestObservedAt: all.latestObservedAt, mode: 'full', since: null, newRows: all.rows }
    }
    const added = database.prepare(`select count(*) as n from ${calendarValueRevisionPolicy.table}
      where observed_at > ?`).get(since) as { n: number }
    const newRows = Number(added.n)
    return { rows: previous.rows + newRows, latestObservedAt: latest, mode: 'incremental', since, newRows }
  } catch {
    // 数不出来就是「不知道」：`rows: 0` 会被读成「这张表是空的」，所以抛给调用方由它记一条失败。
    throw new Error('value-revision-inventory-unavailable')
  }
}

/** 一致性守卫：每格最新一条 `write` 的 `value_after` 必须等于当前 `values_json` 该字段。 */
export function calendarValueRevisionMismatches(database: DatabaseSync): number {
  const table = calendarStandardTablePolicy.eventsTable
  const exists = database.prepare(`select 1 from sqlite_master where type='table' and name=?`)
    .get(calendarValueRevisionPolicy.table)
  if (exists === undefined) return 0
  /**
   * **两套断言，分开判**（用户 2026-11-20，Chief 钉死）：
   * - `decision='write'` → `value_after` 必须等于当前 `values_json` 那格；
   * - `keep:*` → `value_after IS NULL`，且**当前值仍等于被保住的旧值**（这才是「拒绝覆盖」的证据）。
   * 写成一条全量断言会在每条 keep 上都报红，然后必然有人把守卫放宽成永远通过。
   */
  const rows = database.prepare(`select a.field, a.value_before, a.value_after, a.decision, e.values_json
    from ${calendarValueRevisionPolicy.table} a
    join ${table} e on e.country_code=a.country_code and e.metric_key=a.metric_key
      and e.period_key=a.period_key and e.first_scheduled_date=a.first_scheduled_date
    where a.decision <> ? and a.observed_at = (select max(b.observed_at) from ${calendarValueRevisionPolicy.table} b
        where b.country_code=a.country_code and b.metric_key=a.metric_key and b.period_key=a.period_key
          and b.first_scheduled_date=a.first_scheduled_date and b.field=a.field)`).all(crossSourceConflictDecision) as
    Array<{ field: string; value_before: string | null; value_after: string | null
      decision: CalendarMergeDecision; values_json: string }>
  let mismatched = 0
  for (const row of rows) {
    let current: string | null
    try {
      const values = JSON.parse(row.values_json) as Record<string, unknown>
      current = values[row.field] === undefined || values[row.field] === null ? null : String(values[row.field])
    } catch { mismatched += 1; continue }
    if (row.decision === 'write') { if (current !== row.value_after) mismatched += 1 }
    else if (row.value_after !== null || current !== row.value_before) mismatched += 1
  }
  return mismatched
}
