/**
 * 殿工作记录的**存储层**（通用层）：建表、旧表迁移、唯一写入入口 `recordWork`。
 *
 * 三条不变量：
 * 1. 一行 = 一次状态变化；`(work_key, revision)` 唯一，**不原地 UPDATE**——改状态必须追加新行，
 *    否则增量读口（按 `seq`）永远看不见这次变化；
 * 2. `seq` 用 `AUTOINCREMENT`：保留期删老行只留空洞，持有游标的读者不会漏行；
 * 3. `actor_key` 的 CHECK 来自**名册**（`WorkLogActorPolicy.writableActorKeys`），不写死任何角色；
 *    旧库的 CHECK 只能靠重建表替换，迁移前后必须 `count(*)` 相等 + 抽样逐行相等。
 */
import type { DatabaseSync } from 'node:sqlite'

import { actorDeclarationOf, renderableDeclarationOf } from '../contracts/actorDeclarations'
import type { WorkLogActorPolicy } from '../contracts/actorRoster'
import {
  WORK_LOG_ACTION_STATUS,
  WORK_LOG_ANALYSIS_SUMMARY_KEY,
  WORK_LOG_UNIFIED_EVENT_KIND,
  workLogEventKinds,
  workLogLifecycleStatuses,
  workLogPolicy,
  workLogStatusesOf,
  type WorkLogAction,
  type WorkLogRecordInput
} from '../contracts/workLog'

/** 新表名（通用层不再带产品前缀）。 */
export const AGENT_HALL_WORK_LOG_TABLE = 'agent_hall_work_log'
/** 旧表名：只活在迁移脚本里，迁移完成后从库里消失。 */
export const LEGACY_WORK_LOG_TABLE = 'mi_work_log'

/** 写入被拒的原因（读者可见的错误码；调用方按它决定是配置错还是名册没注入）。 */
export class WorkLogWriteRejected extends Error {
  constructor(
    readonly code:
      | 'work-log-actor-not-in-roster'
      | 'work-log-actor-disabled'
      | 'work-log-handoff-target-not-in-roster'
      | 'work-log-handoff-target-required'
      | 'work-log-accepted-from-requires-start'
      | 'work-log-revision-not-positive',
    message: string
  ) {
    super(message)
    this.name = 'WorkLogWriteRejected'
  }
}

function sqlList(values: readonly string[]): string {
  return values.map((value) => `'${value.replaceAll("'", "''")}'`).join(', ')
}

/** CHECK 片段：每类事件只接受自己的状态集合（闭集来自契约，不在这里手抄）。 */
function statusCheckSql(): string {
  return workLogEventKinds
    .map((kind) => `(event_kind = '${kind}' AND status IN (${sqlList(workLogStatusesOf(kind))}))`)
    .join(' OR ')
}

function tableSql(table: string, policy: WorkLogActorPolicy): string {
  return `
    CREATE TABLE IF NOT EXISTS ${table} (
      seq                    INTEGER PRIMARY KEY AUTOINCREMENT,
      id                     TEXT    NOT NULL UNIQUE,
      work_key               TEXT    NOT NULL,
      revision               INTEGER NOT NULL CHECK (revision >= 1),
      schema_version         INTEGER NOT NULL,
      payload_schema_version INTEGER NOT NULL,
      occurred_at            TEXT    NOT NULL,
      recorded_at            TEXT    NOT NULL,
      event_kind             TEXT    NOT NULL CHECK (event_kind IN (${sqlList(workLogEventKinds)})),
      status                 TEXT    NOT NULL CHECK (${statusCheckSql()}),
      actor_key              TEXT    NOT NULL DEFAULT '' CHECK (actor_key IN (${sqlList(policy.writableActorKeys)})),
      module_id              TEXT,
      trigger_rule_id        TEXT,
      title_key              TEXT    NOT NULL,
      title_params_json      TEXT    NOT NULL DEFAULT '{}',
      detail_ref_json        TEXT    NOT NULL DEFAULT '{}',
      payload_json           TEXT    NOT NULL DEFAULT '{}',
      handoff_to             TEXT,
      accepted_from          TEXT,
      parent_revision        INTEGER,
      reason_key             TEXT,
      run_id                 TEXT,
      event_group_id         TEXT,
      conclusion_version     INTEGER
    )
  `
}

function indexesSql(table: string): readonly string[] {
  return [
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_agent_hall_work_log_work_revision ON ${table} (work_key, revision)`,
    `CREATE INDEX IF NOT EXISTS ix_agent_hall_work_log_occurred ON ${table} (occurred_at DESC, seq DESC)`,
    `CREATE INDEX IF NOT EXISTS ix_agent_hall_work_log_actor ON ${table} (actor_key, seq DESC)`,
    `CREATE INDEX IF NOT EXISTS ix_agent_hall_work_log_kind ON ${table} (event_kind, seq DESC)`,
    // S5 §9.5：结论按运行查（唯一部分索引）、按组取「这一组第几版」。
    `CREATE UNIQUE INDEX IF NOT EXISTS ux_agent_hall_work_log_run ON ${table} (run_id) WHERE run_id IS NOT NULL`,
    `CREATE INDEX IF NOT EXISTS ix_agent_hall_work_log_group ON ${table} (event_group_id, occurred_at DESC)`
  ]
}

const COLUMNS = [
  'seq', 'id', 'work_key', 'revision', 'schema_version', 'payload_schema_version',
  'occurred_at', 'recorded_at', 'event_kind', 'status', 'actor_key', 'module_id',
  'trigger_rule_id', 'title_key', 'title_params_json', 'detail_ref_json', 'payload_json',
  'handoff_to', 'accepted_from', 'parent_revision', 'reason_key',
  'run_id', 'event_group_id', 'conclusion_version'
] as const

/** 旧库只有前 17 列（到 `payload_json`）；追加列走 ALTER，不重建表。 */
const ADDED_COLUMNS = [
  ['run_id', 'run_id TEXT'],
  ['event_group_id', 'event_group_id TEXT'],
  ['conclusion_version', 'conclusion_version INTEGER']
] as const

function ensureAddedColumns(database: DatabaseSync, table: string): void {
  const present = new Set(
    (database.prepare(`PRAGMA table_info(${table})`).all() as ReadonlyArray<Record<string, unknown>>).map((row) =>
      String(row.name)
    )
  )
  for (const [name, definition] of ADDED_COLUMNS) {
    if (!present.has(name)) database.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`)
  }
}

const LEGACY_COLUMNS = COLUMNS.slice(0, 17)

export type WorkLogMigrationReport = Readonly<{
  action: 'created' | 'existing' | 'rebuilt'
  table: string
  /** 迁移前旧表的行数（没有旧表时为 0）。 */
  before: number
  /** 迁移后新表行数（`existing` 时为当前行数）。 */
  after: number
  /** 抽样比对的 seq 列表（首、中、尾）。 */
  sampled: readonly number[]
  /** 抽样里逐列不一致的 seq（非空即迁移失败，调用方必须回滚）。 */
  mismatches: readonly number[]
}>

function tableExists(database: DatabaseSync, name: string): boolean {
  return database.prepare("select 1 as present from sqlite_master where type='table' and name = ?").get(name) !== undefined
}

function tableSqlOf(database: DatabaseSync, name: string): string {
  const row = database.prepare("select sql from sqlite_master where type='table' and name = ?").get(name) as
    | Record<string, unknown>
    | undefined
  return String(row?.sql ?? '')
}

function countOf(database: DatabaseSync, table: string): number {
  const row = database.prepare(`select count(*) as total from ${table}`).get() as Record<string, unknown> | undefined
  return Number(row?.total ?? 0)
}

function sampleSeqs(database: DatabaseSync, table: string): readonly number[] {
  const total = countOf(database, table)
  if (total === 0) return []
  const rows = database
    .prepare(`select seq from ${table} order by seq limit 3`)
    .all() as ReadonlyArray<Record<string, unknown>>
  const middle = database
    .prepare(`select seq from ${table} order by seq limit 1 offset ?`)
    .get(Math.floor(total / 2)) as Record<string, unknown> | undefined
  const last = database
    .prepare(`select seq from ${table} order by seq desc limit 1`)
    .get() as Record<string, unknown> | undefined
  const seqs = new Set<number>()
  for (const row of rows) seqs.add(Number(row.seq))
  if (middle !== undefined) seqs.add(Number(middle.seq))
  if (last !== undefined) seqs.add(Number(last.seq))
  return [...seqs].sort((left, right) => left - right)
}

function rowOf(database: DatabaseSync, table: string, seq: number, columns: readonly string[]): string {
  const row = database.prepare(`select ${columns.join(', ')} from ${table} where seq = ?`).get(seq) as
    | Record<string, unknown>
    | undefined
  return JSON.stringify(columns.map((column) => row?.[column] ?? null))
}

/**
 * 建表（幂等）并接管旧表：旧表存在、新表不存在时**复制 → 对账 → 删旧表**。
 *
 * 重建判据（与旧实现同一套思路）：表里的 CHECK 不认名册里的每个可写角色、或不认新的事件类型，
 * 就整表重建。SQLite 改 CHECK 只能重建，所以「重建」与「迁移」是同一个动作。
 */
export function ensureWorkLogSchema(database: DatabaseSync, policy: WorkLogActorPolicy): WorkLogMigrationReport {
  const legacyExists = tableExists(database, LEGACY_WORK_LOG_TABLE)
  const exists = tableExists(database, AGENT_HALL_WORK_LOG_TABLE)
  const existsSql = exists ? tableSqlOf(database, AGENT_HALL_WORK_LOG_TABLE) : ''
  const needsRebuild =
    exists && (policy.writableActorKeys.some((key) => !existsSql.includes(`'${key}'`)) || !existsSql.includes("'work'"))

  if (!exists && !legacyExists) {
    database.exec(tableSql(AGENT_HALL_WORK_LOG_TABLE, policy))
    for (const statement of indexesSql(AGENT_HALL_WORK_LOG_TABLE)) database.exec(statement)
    return Object.freeze({ action: 'created', table: AGENT_HALL_WORK_LOG_TABLE, before: 0, after: 0, sampled: [], mismatches: [] })
  }

  if (exists && !needsRebuild) {
    ensureAddedColumns(database, AGENT_HALL_WORK_LOG_TABLE)
    for (const statement of indexesSql(AGENT_HALL_WORK_LOG_TABLE)) database.exec(statement)
    return Object.freeze({
      action: 'existing',
      table: AGENT_HALL_WORK_LOG_TABLE,
      before: countOf(database, AGENT_HALL_WORK_LOG_TABLE),
      after: countOf(database, AGENT_HALL_WORK_LOG_TABLE),
      sampled: [],
      mismatches: []
    })
  }

  const before = legacyExists ? countOf(database, LEGACY_WORK_LOG_TABLE) : countOf(database, AGENT_HALL_WORK_LOG_TABLE)
  const source = legacyExists ? LEGACY_WORK_LOG_TABLE : AGENT_HALL_WORK_LOG_TABLE
  // 只复制源表真实有的列：老新表都可能缺列（旧库缺 handoff_*，新库重建时列全）。
  const present = new Set(
    (
      database.prepare(`PRAGMA table_info(${source})`).all() as ReadonlyArray<Record<string, unknown>>
    ).map((row) => String(row.name))
  )
  const sourceColumns = (legacyExists ? LEGACY_COLUMNS : COLUMNS).filter((column) => present.has(column))
  const sampled = sampleSeqs(database, source)
  // 重建已有新表时不能先把它 DROP 掉再 SELECT 自己（行会归零）：先建临时表复制、对账、再换名。
  const target = exists && !legacyExists ? `${AGENT_HALL_WORK_LOG_TABLE}_next` : AGENT_HALL_WORK_LOG_TABLE

  // 调用方可能已经在一个事务里（装配期建表就是这样）：那时不自己开事务，跟着外层提交/回滚。
  const ownTransaction = !database.isTransaction
  if (ownTransaction) database.exec('begin immediate')
  try {
    if (target !== AGENT_HALL_WORK_LOG_TABLE) database.exec(`DROP TABLE IF EXISTS ${target}`)
    database.exec(tableSql(target, policy))
    database.exec(`INSERT INTO ${target} (${sourceColumns.join(', ')}) SELECT ${sourceColumns.join(', ')} FROM ${source}`)
    const after = countOf(database, target)
    const mismatches = sampled.filter(
      (seq) => rowOf(database, source, seq, sourceColumns) !== rowOf(database, target, seq, sourceColumns)
    )
    if (after !== before || mismatches.length > 0) {
      throw new Error(
        `work log migration mismatch: before=${before} after=${after} sampled=${sampled.join(',')} mismatches=${mismatches.join(',')}`
      )
    }
    if (target !== AGENT_HALL_WORK_LOG_TABLE) {
      database.exec(`DROP TABLE ${source}`)
      database.exec(`ALTER TABLE ${target} RENAME TO ${AGENT_HALL_WORK_LOG_TABLE}`)
    }
    if (legacyExists) database.exec(`DROP TABLE ${LEGACY_WORK_LOG_TABLE}`)
    for (const statement of indexesSql(AGENT_HALL_WORK_LOG_TABLE)) database.exec(statement)
    if (ownTransaction) database.exec('commit')
    return Object.freeze({ action: 'rebuilt', table: AGENT_HALL_WORK_LOG_TABLE, before, after, sampled, mismatches: [] })
  } catch (error) {
    if (ownTransaction) {
      try {
        database.exec('rollback')
      } catch {
        /* 保留原始失败 */
      }
    }
    throw error
  }
}

/** 行 id：同一条链的同一个 revision 只可能有一行（库里有唯一索引兜底）。沿用旧格式 `work_key:revision`。 */
export function workLogRowId(workKey: string, revision: number): string {
  return `${workKey}:${revision}`
}

export type WorkLogRow = Readonly<{
  workKey: string
  revision: number
  actorKey: string
  occurredAt: string
  recordedAt: string
  eventKind: string
  status: string
  moduleId?: string | null
  triggerRuleId?: string | null
  titleKey: string
  titleParams?: Readonly<Record<string, unknown>>
  detailRef?: Readonly<Record<string, unknown>>
  payload?: Readonly<Record<string, unknown>>
  payloadSchemaVersion: number
  handoffTo?: string
  acceptedFrom?: string
  parentRevision?: number
  reasonKey?: string
}>

/** 纯插入（不做业务判断）：调用方负责把 payload 与标题键准备好。 */
export function insertWorkLogRow(database: DatabaseSync, row: WorkLogRow): number {
  // S5 §9.5 的三个查询列由**唯一写入入口**从行内容派生，不另起第二套写入：
  // `run_id` 来自指针 `detailRef.runId`，组与版本来自同一笔写进 payload 的结论。
  const summary =
    typeof row.payload?.[WORK_LOG_ANALYSIS_SUMMARY_KEY] === 'object' &&
    row.payload[WORK_LOG_ANALYSIS_SUMMARY_KEY] !== null &&
    !Array.isArray(row.payload[WORK_LOG_ANALYSIS_SUMMARY_KEY])
      ? (row.payload[WORK_LOG_ANALYSIS_SUMMARY_KEY] as Readonly<Record<string, unknown>>)
      : undefined
  // `run_id` 只落在带结论的那一行上：一次运行有开始/终态多行，唯一部分索引只能管「这一跑的
  // 结论在哪一行」。开始行没有结论，`run_id` 留空。
  const runId = summary !== undefined && typeof row.detailRef?.runId === 'string' ? row.detailRef.runId : null
  const eventGroupId = typeof summary?.eventGroupId === 'string' ? summary.eventGroupId : null
  const conclusionVersion = typeof summary?.version === 'number' ? summary.version : null
  const result = database
    .prepare(
      `insert into ${AGENT_HALL_WORK_LOG_TABLE} (
        id, work_key, revision, schema_version, payload_schema_version,
        occurred_at, recorded_at, event_kind, status, actor_key,
        module_id, trigger_rule_id, title_key, title_params_json, detail_ref_json, payload_json,
        handoff_to, accepted_from, parent_revision, reason_key,
        run_id, event_group_id, conclusion_version
      ) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
    )
    .run(
      workLogRowId(row.workKey, row.revision),
      row.workKey,
      row.revision,
      workLogPolicy.schemaVersion,
      row.payloadSchemaVersion,
      row.occurredAt,
      row.recordedAt,
      row.eventKind,
      row.status,
      row.actorKey,
      row.moduleId ?? null,
      row.triggerRuleId ?? null,
      row.titleKey,
      JSON.stringify(row.titleParams ?? {}),
      JSON.stringify(row.detailRef ?? {}),
      JSON.stringify(row.payload ?? {}),
      row.handoffTo ?? null,
      row.acceptedFrom ?? null,
      row.parentRevision ?? null,
      row.reasonKey ?? null,
      runId,
      eventGroupId,
      conclusionVersion
    )
  return Number(result.lastInsertRowid)
}

/**
 * **唯一写入入口**（用户 2026-12-17）：六类动作统一落库。
 *
 * 校验分三层，缺一条都会让「谁写的」失真：
 * 1. actor 必须在名册里（`work-log-actor-not-in-roster`）——小弟能不能写由名册决定，不由写死清单；
 * 2. 有声明且声明 `enabled: false` → 拒写（灰着的角色没有写点）；**没有声明照样能写**；
 * 3. 交接必须说清交给谁、`acceptedFrom` 只能出现在 `start` 上。
 */
export function recordWork(database: DatabaseSync, policy: WorkLogActorPolicy, input: WorkLogRecordInput): number {
  if (!policy.isWritable(input.actorKey)) {
    throw new WorkLogWriteRejected('work-log-actor-not-in-roster', `actor not in roster: ${input.actorKey}`)
  }
  const declaration = actorDeclarationOf(input.actorKey)
  if (declaration !== undefined && !declaration.enabled) {
    throw new WorkLogWriteRejected('work-log-actor-disabled', `actor declared disabled: ${input.actorKey}`)
  }
  if (input.event === 'handoff') {
    const target = input.handoff?.to
    if (target === undefined || target.trim() === '') {
      throw new WorkLogWriteRejected('work-log-handoff-target-required', 'handoff requires a target actor')
    }
    if (!policy.isWritable(target)) {
      throw new WorkLogWriteRejected('work-log-handoff-target-not-in-roster', `handoff target not in roster: ${target}`)
    }
  }
  if (input.acceptedFrom !== undefined && input.event !== 'start') {
    throw new WorkLogWriteRejected('work-log-accepted-from-requires-start', 'acceptedFrom is only valid on start')
  }
  if (!Number.isSafeInteger(input.revision) || input.revision < 1) {
    throw new WorkLogWriteRejected('work-log-revision-not-positive', 'revision must be a positive integer')
  }

  const status = input.terminal ?? WORK_LOG_ACTION_STATUS[input.event as WorkLogAction]
  return insertWorkLogRow(database, {
    workKey: input.workKey,
    revision: input.revision,
    actorKey: input.actorKey,
    occurredAt: input.occurredAt,
    recordedAt: input.recordedAt,
    eventKind: WORK_LOG_UNIFIED_EVENT_KIND,
    status,
    titleKey: input.titleKey,
    payloadSchemaVersion: renderableDeclarationOf(input.actorKey).payloadSchemaVersion,
    ...(input.moduleId === undefined ? {} : { moduleId: input.moduleId }),
    ...(input.titleParams === undefined ? {} : { titleParams: input.titleParams }),
    ...(input.detailRef === undefined ? {} : { detailRef: input.detailRef }),
    ...(input.payload === undefined ? {} : { payload: input.payload }),
    ...(input.handoff?.to === undefined ? {} : { handoffTo: input.handoff.to }),
    ...(input.acceptedFrom === undefined ? {} : { acceptedFrom: input.acceptedFrom }),
    ...(input.parentRevision === undefined ? {} : { parentRevision: input.parentRevision }),
    ...(input.reasonKey === undefined ? {} : { reasonKey: input.reasonKey })
  })
}
