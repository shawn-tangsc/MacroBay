import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogAppendedPayload } from '../../../contracts/intelligenceWorkLogEvent'
import {
  workLogAiActionStatuses,
  zodiacActorKeys,
  workLogEventKinds,
  workLogPolicy,
  workLogRuleTriggerStatuses,
  workLogStatusesOf,
  
  type WorkLogActorStatus,
  type WorkLogAppendedEntry,
  type WorkLogEntryInput,
  type ZodiacActorKey
} from '../../../contracts/workLog'
import { workLogActorOf } from '../../../contracts/workLogActors'
import { analysisConclusionRetentionPolicy } from '../retention/analysisConclusionRetention'

/**
 * 十二生肖殿的工作日志表：建表 + **唯一写者** `appendWorkLog`（设计 §2、§5、§7）。
 *
 * 这张表只做两件事，做别的都会把它变成第二个真相：
 * 1. **记事实**：一行 = 一次状态变化。同一次工作从排队到终态追加多行（`work_key` 相同、
 *    `revision` 递增），**不原地 UPDATE**——原地改状态不产生新 `seq`，增量读口永远看不见它。
 * 2. **给游标**：`seq` 用 `AUTOINCREMENT`，只增不重用。保留期删老行后，普通主键会在删到最大行
 *    之后**重用编号**，持有游标的读者会静默漏行；AUTOINCREMENT 让删行只留下「跳过已删」的空洞。
 *
 * 列与 CHECK 逐字来自设计 §2；三个闭集从 `contracts/workLog.ts` 取，代码与库认同一份。
 */

/** 闭集拼进 SQL：值来自契约那份唯一清单，不在这里手抄。 */
function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(',')
}

const EVENT_KINDS_SQL = sqlList(workLogEventKinds)
const RULE_TRIGGER_STATUSES_SQL = sqlList(workLogRuleTriggerStatuses)
const AI_ACTION_STATUSES_SQL = sqlList(workLogAiActionStatuses)
const ACTOR_KEYS_SQL = sqlList(zodiacActorKeys)

/**
 * 建表与四个索引（幂等）。
 *
 * 调用有两处：迁移（`migrateAnalysisSchema`，与其它表同一个事务）和写者自己（构造时建，
 * 单独拿一份库的用例与装配都靠它）。两处都 `if not exists`，重复启动不重建、不加列。
 */
export function createWorkLogSchema(database: DatabaseSync): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ${workLogPolicy.table} (
      seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
      id                     TEXT    NOT NULL UNIQUE,
      work_key               TEXT    NOT NULL,
      revision               INTEGER NOT NULL CHECK (revision >= 1),
      schema_version         INTEGER NOT NULL,
      payload_schema_version INTEGER NOT NULL,
      occurred_at            TEXT    NOT NULL,
      recorded_at            TEXT    NOT NULL,
      event_kind             TEXT    NOT NULL CHECK (event_kind IN (${EVENT_KINDS_SQL})),
      status                 TEXT    NOT NULL CHECK (
                               (event_kind = 'rule-trigger' AND status IN (${RULE_TRIGGER_STATUSES_SQL}))
                            OR (event_kind = 'ai-action'    AND status IN (${AI_ACTION_STATUSES_SQL}))),
      actor_key              TEXT    NOT NULL CHECK (actor_key IN (${ACTOR_KEYS_SQL})),
      module_id              TEXT,
      trigger_rule_id        TEXT,
      title_key              TEXT    NOT NULL,
      title_params_json      TEXT    NOT NULL DEFAULT '{}',
      detail_ref_json        TEXT    NOT NULL DEFAULT '{}',
      payload_json           TEXT    NOT NULL DEFAULT '{}'
    )
  `)
  // 一次工作链的身份：(work_key, revision) 唯一，重复写同一个 revision 是装配错误，抛出来而不是覆盖。
  database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ux_mi_work_log_work_revision ON ${workLogPolicy.table} (work_key, revision)`)
  // 殿列表的默认顺序：最近发生的在前（ISO UTC 字符串可直接比较，见 `requireUtcInstant`）。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_occurred ON ${workLogPolicy.table} (occurred_at DESC, seq DESC)`)
  // 状态条按只数取最近一条 / 有没有 running。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_actor ON ${workLogPolicy.table} (actor_key, seq DESC)`)
  // 视图预设（event_kind 过滤）与按类别的增量。
  database.exec(`CREATE INDEX IF NOT EXISTS ix_mi_work_log_kind ON ${workLogPolicy.table} (event_kind, seq DESC)`)
}

/**
 * 平台 IPC 的叫醒口只在装配根注册一次（`intelligenceModuleRuntimes`）：存储层不 import 平台 IPC，
 * 也不猜产品 id。没注册时写者照常落库，只是没人被叫醒——事件丢了、行不丢。
 */
let registeredEmitter: ((payload: WorkLogAppendedPayload) => void) | undefined

export function registerWorkLogAppendedEmitter(emit: (payload: WorkLogAppendedPayload) => void): void {
  registeredEmitter = emit
}

export type WorkLogStoreOptions = Readonly<{
  /**
   * 提交之后叫醒读方一次，载荷只有 `{ maxSeq }`（事件是叫醒不是事实，见事件契约）。
   *
   * 由调用方注入而不是在这里 import 平台 IPC：存储层不许知道产品事件通道长什么样，
   * 用例里也好换成数组来数「发了几次」。
   */
  emitAppended?: (payload: WorkLogAppendedPayload) => void
}>

/** 正文保留天数：唯一出处是结论保留策略（14 天），这里只换算，不写死数字。 */
export const WORK_LOG_BODY_RETENTION_DAYS = Math.round(analysisConclusionRetentionPolicy.keepMs / 86_400_000)

export type WorkLogListItem = Readonly<{
  seq: number
  workKey: string
  revision: number
  actorKey: ZodiacActorKey
  moduleId: string | null
  eventKind: 'rule-trigger' | 'ai-action'
  status: ReturnType<typeof workLogStatusesOf>[number]
  titleKey: string
  titleParams: Readonly<Record<string, unknown>>
  occurredAt: string
  recordedAt: string
  /**
   * 这一行指回的正文还在不在：`expired` = 本库能证明它被清理了；`unknown` = 指针指向**别的库**
   * （日报期号、播报批 id），本库证不了——不许把「证不了」说成「没问题」。
   */
  bodyState: 'ok' | 'expired' | 'unknown'
  detailRef: Readonly<Record<string, unknown>>
}>

export type WorkLogPage = Readonly<{
  items: readonly WorkLogListItem[]
  nextAfterSeq: number | null
  nextBeforeSeq: number | null
  oldestSeq: number | null
  hasMore: boolean
  cursorExpired: boolean
}>

export type WorkLogDetail = Readonly<{
  workKey: string
  items: readonly WorkLogListItem[]
  /** 整条链的正文状态：本库能证明被清理＝`expired`；指向别的库＝`unknown`，**不许返回空**。 */
  bodyState: 'ok' | 'expired' | 'unknown'
  reasonCode?: 'body-retention-elapsed' | 'body-in-other-store'
  bodyRetentionDays?: number
}>

export type WorkLogStore = Readonly<{
  /** **唯一写入口**：所有行都从这里进库（W1–W6 都不许自己拼 SQL）。 */
  appendWorkLog: (entry: WorkLogEntryInput) => WorkLogAppendedEntry
  /**
   * 状态条（设计 §6.2）：每只最近一条工作的 `occurred_at` + 折叠后仍是 `running` 的条数。
   * **一条聚合查询**，不从 `list` 拼——某只的最近一条可能不在首页（`list` 的 limit ≤ 100）。
   * 十二只都返回：没有行的给 `null`，让界面说「未记录」，不并到「未启用」里。
   */
  statusSummary: () => readonly WorkLogActorStatus[]
  /**
   * 殿列表（设计 §6.1）。`afterSeq` 向前追、`beforeSeq` 向后翻，**两个都给就是非法请求**，
   * 抛错不猜；`limit` 上限 100、默认 50。`items` 已按 `work_key` 折叠（同一条链只留最大 seq）。
   */
  list: (input?: Readonly<{
    afterSeq?: number | null
    beforeSeq?: number | null
    limit?: number
    actorKeys?: readonly ZodiacActorKey[]
    eventKinds?: readonly ('rule-trigger' | 'ai-action')[]
  }>) => WorkLogPage
  /** 抽屉：整条 revision 链（设计 §8 / 架构师 `6d12b97` §8）。 */
  detail: (workKey: string) => WorkLogDetail
}>

export function createWorkLogStore(database: DatabaseSync, options: WorkLogStoreOptions = {}): WorkLogStore {
  const emitAppended = options.emitAppended ?? registeredEmitter
  /** 外层事务里写完、还没到提交时刻的那批最大 seq（同批只叫醒一次）。 */
  let pendingMaxSeq = 0
  let flushScheduled = false

  // 构造即建表：装配与用例都不该先 append 一次才让表存在（旧库重开只再确认一次表）。
  createWorkLogSchema(database)

  /**
   * 叫醒读方。**叫醒失败不许把已经提交的写入变成失败**：事件会丢、会成为多一次空拉取，
   * 但行已经在库里，下一次 append 或页面重载都会把游标补上。
   */
  function emitNow(maxSeq: number): void {
    if (emitAppended === undefined) return
    try {
      emitAppended(Object.freeze({ maxSeq }))
    } catch {
      // 见上：叫醒是叫醒，不是事实。
    }
  }

  /**
   * 写在**调用方的事务**里时，`appendWorkLog` 不知道外层什么时候提交，于是把叫醒排到本次同步块
   * 之后的第一个微任务——库的事务都是同步的（`DatabaseSync`），那一刻外层已经提交。
   *
   * 三道保险，缺一条都会变成「事件说写了、读者拉不到」：
   * 1. 还在事务里（跨 tick 的异常事务）就不叫醒，把 `maxSeq` 留给下一次 append 合并；
   * 2. 行不在库里（外层回滚了）就不叫醒——回滚不该发事件；
   * 3. 同一批多行 / 同一事务多次 append 只发一次，取最大 seq。
   */
  function scheduleAfterCommit(maxSeq: number): void {
    pendingMaxSeq = Math.max(pendingMaxSeq, maxSeq)
    if (flushScheduled) return
    flushScheduled = true
    queueMicrotask(flushPending)
  }

  function flushPending(): void {
    flushScheduled = false
    if (pendingMaxSeq <= 0) return
    // 库可能已经被关掉（关库发生在微任务之前）：那一刻没有读者可叫醒，静默收手。不包这一层，
    // 这就是一个未捕获异常，会把已经跑完的用例判成全红。
    try {
      if (database.isTransaction) return
      const maxSeq = pendingMaxSeq
      pendingMaxSeq = 0
      const present = database.prepare(`select 1 as present from ${workLogPolicy.table} where seq = ?`).get(maxSeq) !== undefined
      if (present) emitNow(maxSeq)
    } catch {
      pendingMaxSeq = 0
    }
  }

  function appendWorkLog(entry: WorkLogEntryInput): WorkLogAppendedEntry {
    validateWrite(entry)
    const declaration = workLogActorOf(entry.actorKey)
    const id = workLogRowId(entry)

    const ownTransaction = !database.isTransaction
    if (ownTransaction) database.exec('begin immediate')
    let seq: number
    try {
      const result = database.prepare(`
        insert into ${workLogPolicy.table} (
          id, work_key, revision, schema_version, payload_schema_version,
          occurred_at, recorded_at, event_kind, status, actor_key,
          module_id, trigger_rule_id, title_key, title_params_json, detail_ref_json, payload_json
        ) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      `).run(
        id, entry.workKey, entry.revision, workLogPolicy.schemaVersion,
        declaration.payloadSchemaVersion,
        entry.occurredAt, entry.recordedAt, entry.eventKind, entry.status, entry.actorKey,
        entry.moduleId ?? null, entry.triggerRuleId ?? null, entry.titleKey,
        jsonOf(entry.titleParams), jsonOf(entry.detailRef), jsonOf(entry.payload)
      )
      seq = Number(result.lastInsertRowid)
      if (ownTransaction) database.exec('commit')
    } catch (error) {
      // 自己的事务自己收；外层事务抛出去，由外层回滚。
      if (ownTransaction) {
        try { database.exec('rollback') } catch { /* 保留原始失败 */ }
      }
      throw error
    }
    // 提交之后才叫醒（同事务的调用方由微任务兜住，见 `scheduleAfterCommit`）。
    if (ownTransaction) emitNow(seq)
    else scheduleAfterCommit(seq)
    return appendedEntry(entry, { seq, id, payloadSchemaVersion: declaration.payloadSchemaVersion })
  }

  function statusSummary(): readonly WorkLogActorStatus[] {
    // 只看每条链的最新一行（按 work_key 取 max(seq) 折叠）：一条已经 succeeded 的工作，
    // 它早先那行 running 不该还被算成「进行中」。
    const rows = database.prepare(`
      select actor_key,
             max(occurred_at) as last_occurred_at,
             sum(case when status = 'running' then 1 else 0 end) as running
        from ${workLogPolicy.table}
       where seq in (select max(seq) from ${workLogPolicy.table} group by work_key)
       group by actor_key
    `).all() as Record<string, unknown>[]
    const byActor = new Map(rows.map((row) => [String(row.actor_key), row]))
    return zodiacActorKeys.map((actorKey: ZodiacActorKey) => {
      const row = byActor.get(actorKey)
      if (row === undefined) return Object.freeze({ actorKey, lastOccurredAt: null, running: 0 })
      return Object.freeze({
        actorKey,
        lastOccurredAt: row.last_occurred_at === null ? null : String(row.last_occurred_at),
        running: Number(row.running ?? 0)
      })
    })
  }


  const PAGE_DEFAULT_LIMIT = 50
  const PAGE_MAX_LIMIT = 100

  function bodyStateOf(detailRef: Readonly<Record<string, unknown>>): 'ok' | 'expired' | 'unknown' {
    const runId = detailRef.runId
    if (typeof runId === 'string' && runId !== '') {
      return database.prepare('select 1 as present from mi_analysis_runs where id=?').get(runId) === undefined ? 'expired' : 'ok'
    }
    const summaryId = detailRef.summaryId
    if (typeof summaryId === 'string' && summaryId !== '') {
      return database.prepare('select 1 as present from mi_analysis_summaries where id=?').get(summaryId) === undefined ? 'expired' : 'ok'
    }
    // 指到别的库（日报期号、播报批 id）：本库既证不了「在」也证不了「清了」，答 unknown。
    // 等那两个库给出「这一版还在不在」的读口，再升级成 ok/expired（Chief 2026-12-09）。
    if (typeof detailRef.edition === 'string' || typeof detailRef.broadcast === 'string') return 'unknown'
    return 'ok'
  }

  function itemOf(row: Record<string, unknown>): WorkLogListItem {
    const detailRef = parseJson(row.detail_ref_json)
    return Object.freeze({
      seq: Number(row.seq),
      workKey: String(row.work_key),
      revision: Number(row.revision),
      actorKey: String(row.actor_key) as ZodiacActorKey,
      moduleId: row.module_id === null || row.module_id === undefined ? null : String(row.module_id),
      eventKind: String(row.event_kind) as 'rule-trigger' | 'ai-action',
      status: String(row.status) as WorkLogListItem['status'],
      titleKey: String(row.title_key),
      titleParams: parseJson(row.title_params_json),
      occurredAt: String(row.occurred_at),
      recordedAt: String(row.recorded_at),
      bodyState: bodyStateOf(detailRef),
      detailRef
    })
  }

  /** 同一批里按 `work_key` 折叠：一条工作只留链内最大 `seq` 那一行（§2.2）。 */
  function folded(rows: readonly Record<string, unknown>[]): WorkLogListItem[] {
    const latest = new Map<string, Record<string, unknown>>()
    for (const row of rows) {
      const key = String(row.work_key)
      const previous = latest.get(key)
      if (previous === undefined || Number(row.seq) > Number(previous.seq)) latest.set(key, row)
    }
    return [...latest.values()].sort((left, right) => Number(left.seq) - Number(right.seq)).map(itemOf)
  }

  function list(input: Parameters<NonNullable<WorkLogStore['list']>>[0] = {}): WorkLogPage {
    const afterSeq = input.afterSeq ?? null
    const beforeSeq = input.beforeSeq ?? null
    // 两个都给＝读者自己也不知道要哪一种方向：拒绝，不猜。
    if (afterSeq !== null && beforeSeq !== null) throw new Error('work-log-cursor-conflict')
    const limit = Math.max(1, Math.min(PAGE_MAX_LIMIT, Number.isSafeInteger(input.limit) ? Number(input.limit) : PAGE_DEFAULT_LIMIT))

    const filters: string[] = []
    const parameters: string[] = []
    if (input.actorKeys !== undefined && input.actorKeys.length > 0) {
      filters.push(`actor_key in (${input.actorKeys.map(() => '?').join(',')})`)
      parameters.push(...input.actorKeys)
    }
    if (input.eventKinds !== undefined && input.eventKinds.length > 0) {
      filters.push(`event_kind in (${input.eventKinds.map(() => '?').join(',')})`)
      parameters.push(...input.eventKinds)
    }
    const where = filters.length === 0 ? '' : ` where ${filters.join(' and ')}`

    const oldestRow = database.prepare(`select min(seq) as oldest from ${workLogPolicy.table}${where}`).get(...parameters) as Record<string, unknown> | undefined
    const oldestSeq = oldestRow?.oldest === null || oldestRow?.oldest === undefined ? null : Number(oldestRow.oldest)

    if (afterSeq !== null) {
      // 游标比最老的还老：中间那一段已经被保留期删了。**不许**当成「没有新记录」。
      const cursorExpired = oldestSeq !== null && afterSeq < oldestSeq - 1
      const rows = database.prepare(`select * from ${workLogPolicy.table}${where === '' ? ' where' : `${where} and`} seq > ? order by seq asc limit ?`)
        .all(...parameters, afterSeq, limit + 1) as Record<string, unknown>[]
      const hasMore = rows.length > limit
      const page = rows.slice(0, limit)
      const items = folded(page)
      return Object.freeze({
        items,
        nextAfterSeq: items.length === 0 ? afterSeq : items[items.length - 1]!.seq,
        nextBeforeSeq: null,
        oldestSeq,
        hasMore,
        cursorExpired
      })
    }

    // 默认与向后翻：最近发生的在前。
    const rows = (beforeSeq === null
      ? database.prepare(`select * from ${workLogPolicy.table}${where} order by seq desc limit ?`).all(...parameters, limit + 1)
      : database.prepare(`select * from ${workLogPolicy.table}${where === '' ? ' where' : `${where} and`} seq < ? order by seq desc limit ?`).all(...parameters, beforeSeq, limit + 1)) as Record<string, unknown>[]
    const hasMore = rows.length > limit
    const page = rows.slice(0, limit)
    const items = folded(page)
    return Object.freeze({
      items,
      nextAfterSeq: null,
      nextBeforeSeq: items.length === 0 ? beforeSeq : items[0]!.seq,
      oldestSeq,
      hasMore,
      cursorExpired: false
    })
  }

  function detail(workKey: string): WorkLogDetail {
    const rows = database.prepare(`select * from ${workLogPolicy.table} where work_key=? order by revision asc, seq asc`).all(workKey) as Record<string, unknown>[]
    const items = rows.map(itemOf)
    const latest = items[items.length - 1]
    if (latest === undefined) {
      return Object.freeze({ workKey, items, bodyState: 'ok' })
    }
    if (latest.bodyState === 'expired') {
      return Object.freeze({ workKey, items, bodyState: 'expired', reasonCode: 'body-retention-elapsed', bodyRetentionDays: WORK_LOG_BODY_RETENTION_DAYS })
    }
    if (latest.bodyState === 'unknown') {
      return Object.freeze({ workKey, items, bodyState: 'unknown', reasonCode: 'body-in-other-store' })
    }
    return Object.freeze({ workKey, items, bodyState: 'ok' })
  }

  return Object.freeze({ appendWorkLog, statusSummary, list, detail })
}

/** 行身份：`${work_key}:${revision}`（设计 §2 的 `id` 定义）。 */
export function workLogRowId(entry: Readonly<{ workKey: string; revision: number }>): string {
  return `${entry.workKey}:${entry.revision}`
}

/** 写进去的那一行：入参 + 库给的游标 + 登记表决定的版本（调用方不许自报这两样）。 */
function appendedEntry(
  entry: WorkLogEntryInput,
  base: Readonly<{ seq: number; id: string; payloadSchemaVersion: number }>
): WorkLogAppendedEntry {
  return entry.eventKind === 'rule-trigger'
    ? { ...entry, ...base }
    : { ...entry, ...base }
}

/**
 * 一次写入的契约校验。**库里的 CHECK 是最后一道**，这里先给出说得清的错误码：
 * 写点接错人、拿别只的标题键、状态与类别不配对，都应该在写之前就炸出名字，而不是等 SQLite 报
 * `CHECK constraint failed` 让人去猜是哪一列。
 */
function validateWrite(entry: WorkLogEntryInput): void {
  const declaration = workLogActorOf(entry.actorKey)
  // 未启用的两只没有写点：有人给它们写行就是写点接错了。
  if (!declaration.enabled) throw new Error(`work-log-actor-disabled:${entry.actorKey}`)
  if (typeof entry.workKey !== 'string' || entry.workKey.trim() === '') throw new Error('work-log-work-key-missing')
  if (!Number.isInteger(entry.revision) || entry.revision < 1) throw new Error(`work-log-revision-invalid:${entry.revision}`)
  // 这只登记了哪几类事件：登记表是「它会写什么」的唯一出处，写别类就是接错线。
  if (!declaration.eventKinds.includes(entry.eventKind)) {
    throw new Error(`work-log-actor-kind-undeclared:${entry.actorKey}:${entry.eventKind}`)
  }
  // 状态必须属于这一类事件（库里的 CHECK 与这里同源）。
  if (!workLogStatusesOf(entry.eventKind).includes(entry.status)) {
    throw new Error(`work-log-status-kind-mismatch:${entry.eventKind}:${entry.status}`)
  }
  // 规则触发必须说清是哪条规则；AI 动作可空。
  if (entry.eventKind === 'rule-trigger' && (entry.triggerRuleId ?? '').trim() === '') {
    throw new Error(`work-log-trigger-rule-missing:${entry.workKey}`)
  }
  // 行标题只许用这只登记过的键：写句子、或抄别只的键都不行（可见文案零字面量）。
  if (typeof entry.titleKey !== 'string' || entry.titleKey === '') {
    throw new Error(`work-log-title-key-missing:${entry.actorKey}`)
  }
  if (!declaration.titleKeys.includes(entry.titleKey)) {
    throw new Error(`work-log-title-key-undeclared:${entry.actorKey}:${entry.titleKey}`)
  }
  requireUtcInstant(entry.occurredAt, 'occurred-at')
  requireUtcInstant(entry.recordedAt, 'recorded-at')
}

/**
 * 时刻必须是 `Date.prototype.toISOString()` 的形状。
 *
 * 不是为了好看：`occurred_at` 的倒序索引与游标比较都靠**字符串直接比**，混进
 * `2026-12-09T05:00:00Z`（没有毫秒）会让同一天的排序出错。UTC 也在这里钉死——读者看不见的
 * 记账一律 UTC（团队时区口径），本地时区字符串会在排序里排到错误的一天。
 */
function requireUtcInstant(value: string, field: string): void {
  if (typeof value !== 'string' || value === '') throw new Error(`work-log-${field}-missing`)
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
    throw new Error(`work-log-${field}-not-utc:${value}`)
  }
}

function parseJson(raw: unknown): Readonly<Record<string, unknown>> {
  if (typeof raw !== 'string' || raw === '') return Object.freeze({})
  try {
    const parsed: unknown = JSON.parse(raw)
    return parsed !== null && typeof parsed === 'object' ? Object.freeze(parsed as Record<string, unknown>) : Object.freeze({})
  } catch {
    return Object.freeze({})
  }
}

function jsonOf(value: Readonly<Record<string, unknown>> | undefined): string {
  return JSON.stringify(value ?? {})
}
