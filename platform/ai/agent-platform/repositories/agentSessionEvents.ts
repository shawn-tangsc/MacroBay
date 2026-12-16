import type { DatabaseSync } from 'node:sqlite'

import type { PlatformDatabase } from '../../../storage/platformDatabase/createPlatformDatabase'
import {
  AGENT_SESSION_EVENTS_MIGRATION_ID,
  AGENT_SESSION_EVENTS_SCHEMA_VERSION,
  AGENT_SESSION_EVENTS_VERSION_KEY
} from '../../../storage/platformDatabase/migrations/agentSessionEventLedger'

/** 这个 build 读得懂的账本版本；读侧接受 0..它，只拒绝比它新的库。 */
export { AGENT_SESSION_EVENTS_SCHEMA_VERSION }

/**
 * 过程事件账本的读写层（r49 §3.1–§3.5）。
 *
 * **这一层现在没有任何生产者**，这是有意的：先把形状钉住（表、闭集、排序、幂等、版本），
 * 再由翻译层接线。所以它没有任何 UI 或运行时依赖，测试直接用真 SQLite 跑。
 *
 * 三个读法（§3.1 的要求）：
 *   按会话按 epoch 读        `listAgentSessionEventsByEpoch`
 *   按 seq 范围读            `listAgentSessionEventsBySeqRange`
 *   追加写                   `appendAgentSessionEvents`
 *
 * 两条口径写死在这里，不留给调用方猜：
 *   ① 顺序只看 `seq`，不看 `created_at` 也不看到达顺序——重连后到达即乱序（§3.4）。
 *   ② 同一 `(session_id, runtime_epoch, seq)` 再写一次是「重放」：内容相同就跳过并回报
 *      跳过数；内容不同则**整批拒绝**并点名这个键，不许静默覆盖成新内容
 *      （「不许静默吞掉后再写一条新的」）。
 */

/** 账本里允许出现的事件种类（§3.2 十类 + §3.3 的 unknown）。闭集，不在表里的一律拒写。 */
export const agentSessionEventKinds = [
  'turn-start',
  'turn-end',
  'assistant-text',
  'tool-call',
  'tool-result',
  'approval',
  'session-state',
  'compaction',
  'runtime-diagnostic',
  'reader-input',
  'upstream-request',
  'unknown'
] as const

export type AgentSessionEventKind = (typeof agentSessionEventKinds)[number]

const KIND_SET: ReadonlySet<string> = new Set(agentSessionEventKinds)

export function isAgentSessionEventKind(value: unknown): value is AgentSessionEventKind {
  return typeof value === 'string' && KIND_SET.has(value)
}

export type AgentSessionEventRecord = {
  sessionId: string
  runtimeEpoch: string
  seq: number
  kind: AgentSessionEventKind
  turnId: string | null
  /** 观潮自己的形状；上游原始 JSON 不进这一列。 */
  payload: Record<string, unknown>
  createdAt: string
}

export type NewAgentSessionEvent = {
  sessionId: string
  runtimeEpoch: string
  seq: number
  kind: AgentSessionEventKind
  turnId?: string | null
  payload: Record<string, unknown>
  createdAt: string
}

/** 整批写入的结果：`skipped` 是「同键同内容的重放」，不是失败。 */
export type AgentSessionEventsAppendResult = {
  inserted: number
  skipped: number
}

/** 库的形状问题：读/写都不该按自己的列形状硬来。 */
export type AgentSessionEventsSchemaErrorCode = 'ledger-missing' | 'future-schema' | 'version-unreadable'

export class AgentSessionEventsSchemaError extends Error {
  readonly code: AgentSessionEventsSchemaErrorCode
  readonly details: Record<string, unknown>

  constructor(code: AgentSessionEventsSchemaErrorCode, details: Record<string, unknown> = {}) {
    super(
      code === 'future-schema'
        ? `agent-session-events schema is newer than this build (found ${String(details.found)}, supported ${String(details.supported)}).`
        : code === 'version-unreadable'
          ? 'agent-session-events ledger version row is not a readable version; refusing to guess.'
          : `agent-session-events table is missing; the migration ${AGENT_SESSION_EVENTS_MIGRATION_ID} did not run.`
    )
    this.name = 'AgentSessionEventsSchemaError'
    this.code = code
    this.details = details
  }
}

/** 这一批事件不能写：种类不在闭集、字段不合形状，或同键不同内容。 */
export type AgentSessionEventRejectedCode = 'unknown-kind' | 'invalid-event' | 'conflicting-replay'

export class AgentSessionEventRejectedError extends Error {
  readonly code: AgentSessionEventRejectedCode
  readonly details: Record<string, unknown>

  constructor(code: AgentSessionEventRejectedCode, details: Record<string, unknown> = {}) {
    super(`agent-session-event rejected: ${code}`)
    this.name = 'AgentSessionEventRejectedError'
    this.code = code
    this.details = details
  }
}

const TABLE = 'agent_session_events'

const SELECT_COLUMNS = 'session_id, runtime_epoch, seq, kind, turn_id, payload_json, created_at'

type EventRow = {
  session_id: string
  runtime_epoch: string
  seq: number
  kind: string
  turn_id: string | null
  payload_json: string
  created_at: string
}

function assertLedgerReadable(connection: DatabaseSync): void {
  const found = readLedgerVersion(connection)
  if (found > AGENT_SESSION_EVENTS_SCHEMA_VERSION) {
    throw new AgentSessionEventsSchemaError('future-schema', {
      found,
      supported: AGENT_SESSION_EVENTS_SCHEMA_VERSION
    })
  }
  const table = connection
    .prepare("select 1 as present from sqlite_master where type = 'table' and name = ?")
    .get(TABLE) as { present?: number } | undefined
  if (!table?.present) {
    // 「没有账本」与「账本读不到」是两件事：这个 build 一定会跑过建表迁移，
    // 表不在就是库坏了，不能折成空列表（那正是把读不到画成健康）。
    throw new AgentSessionEventsSchemaError('ledger-missing')
  }
}

/**
 * 账本版本跟着账本自己的那一行走（`agent_platform_state_entries`），不占整库的
 * `pragma user_version`。没有这一行 = 还没有版本标记 = 最老的版本（0），照「接受旧版本」处理；
 * 有这一行但读不出整数 = 库坏了，不是「没有版本」——报错，不猜。
 */
function readLedgerVersion(connection: DatabaseSync): number {
  const row = connection
    .prepare('select value_json from agent_platform_state_entries where key = ?')
    .get(AGENT_SESSION_EVENTS_VERSION_KEY) as { value_json?: string } | undefined
  if (!row?.value_json) return 0
  let parsed: unknown
  try {
    parsed = JSON.parse(row.value_json)
  } catch {
    throw new AgentSessionEventsSchemaError('version-unreadable', { reason: 'invalid-json' })
  }
  const version = (parsed as { version?: unknown } | null)?.version
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) {
    throw new AgentSessionEventsSchemaError('version-unreadable', { reason: 'invalid-version', value: version })
  }
  return version
}

function mapEventRow(row: EventRow): AgentSessionEventRecord {
  return {
    sessionId: row.session_id,
    runtimeEpoch: row.runtime_epoch,
    seq: row.seq,
    kind: row.kind as AgentSessionEventKind,
    turnId: row.turn_id,
    payload: parsePayload(row.payload_json, row),
    createdAt: row.created_at
  }
}

function parsePayload(raw: string, row: EventRow): Record<string, unknown> {
  const parsed: unknown = JSON.parse(raw)
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    // 库里的行坏了，是「读不到」，不是「没有」：宁可报错也不返回一个假空。
    throw new AgentSessionEventsSchemaError('ledger-missing', {
      reason: 'payload-not-an-object',
      sessionId: row.session_id,
      runtimeEpoch: row.runtime_epoch,
      seq: row.seq
    })
  }
  return parsed as Record<string, unknown>
}

function serializeEvent(event: NewAgentSessionEvent): {
  payloadJson: string
  turnId: string | null
} {
  if (typeof event.sessionId !== 'string' || event.sessionId.length === 0) {
    throw new AgentSessionEventRejectedError('invalid-event', { field: 'sessionId' })
  }
  if (typeof event.runtimeEpoch !== 'string' || event.runtimeEpoch.length === 0) {
    throw new AgentSessionEventRejectedError('invalid-event', { field: 'runtimeEpoch' })
  }
  if (!Number.isInteger(event.seq) || event.seq < 0) {
    throw new AgentSessionEventRejectedError('invalid-event', { field: 'seq', seq: event.seq })
  }
  if (!isAgentSessionEventKind(event.kind)) {
    throw new AgentSessionEventRejectedError('unknown-kind', {
      kind: event.kind,
      allowed: agentSessionEventKinds
    })
  }
  if (typeof event.createdAt !== 'string' || event.createdAt.length === 0) {
    throw new AgentSessionEventRejectedError('invalid-event', { field: 'createdAt' })
  }
  const payload = event.payload
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AgentSessionEventRejectedError('invalid-event', { field: 'payload' })
  }
  return {
    payloadJson: JSON.stringify(payload),
    turnId: event.turnId ?? null
  }
}

/**
 * 追加一批事件。整批要么全落、要么一条不落：
 * 键重放（同键同内容）跳过并计入 `skipped`；同键不同内容则整批拒绝。
 */
export function appendAgentSessionEvents(
  database: PlatformDatabase,
  events: readonly NewAgentSessionEvent[]
): AgentSessionEventsAppendResult {
  const connection = database.connection
  assertLedgerReadable(connection)

  const prepared = events.map((event) => ({ event, ...serializeEvent(event) }))
  if (prepared.length === 0) return { inserted: 0, skipped: 0 }

  return database.transact(() => {
    let inserted = 0
    let skipped = 0
    for (const item of prepared) {
      const changes = connection
        .prepare(
          `insert into ${TABLE} (session_id, runtime_epoch, seq, kind, turn_id, payload_json, created_at)
           values (?, ?, ?, ?, ?, ?, ?)
           on conflict(session_id, runtime_epoch, seq) do nothing`
        )
        .run(
          item.event.sessionId,
          item.event.runtimeEpoch,
          item.event.seq,
          item.event.kind,
          item.turnId,
          item.payloadJson,
          item.event.createdAt
        ).changes
      if (changes === 1) {
        inserted += 1
        continue
      }
      assertReplayMatches(connection, item.event, item.turnId, item.payloadJson)
      skipped += 1
    }
    return { inserted, skipped }
  })
}

/**
 * 键已存在：只有「同内容重放」才算跳过。内容不同说明上游给了两条不同的东西却编了同一个号，
 * 那是谁都不会知道该留哪条的状态——拒绝，并点名键与差异字段。
 */
function assertReplayMatches(
  connection: DatabaseSync,
  event: NewAgentSessionEvent,
  turnId: string | null,
  payloadJson: string
): void {
  const existing = connection
    .prepare(
      `select kind, turn_id, payload_json, created_at from ${TABLE}
       where session_id = ? and runtime_epoch = ? and seq = ?`
    )
    .get(event.sessionId, event.runtimeEpoch, event.seq) as
    | { kind: string; turn_id: string | null; payload_json: string; created_at: string }
    | undefined
  if (!existing) {
    // 刚 insert 失败又说没有这行：不是重放，是库出了别的问题。
    throw new AgentSessionEventsSchemaError('ledger-missing', {
      reason: 'conflict-row-vanished',
      sessionId: event.sessionId,
      runtimeEpoch: event.runtimeEpoch,
      seq: event.seq
    })
  }
  const differences: string[] = []
  if (existing.kind !== event.kind) differences.push('kind')
  if (existing.turn_id !== turnId) differences.push('turn_id')
  if (existing.payload_json !== payloadJson) differences.push('payload_json')
  if (existing.created_at !== event.createdAt) differences.push('created_at')
  if (differences.length > 0) {
    throw new AgentSessionEventRejectedError('conflicting-replay', {
      sessionId: event.sessionId,
      runtimeEpoch: event.runtimeEpoch,
      seq: event.seq,
      differences
    })
  }
}

/** 一个 epoch 的全部事件，按 `seq` 升序。 */
export function listAgentSessionEventsByEpoch(
  database: PlatformDatabase,
  query: { sessionId: string; runtimeEpoch: string }
): AgentSessionEventRecord[] {
  assertLedgerReadable(database.connection)
  return listByRange(database.connection, query.sessionId, query.runtimeEpoch)
}

/**
 * 这个会话有几段 epoch（一次启动一段），最近一段在前。
 *
 * 为什么要它：界面要画「运行时重启过，以下是新的一段」，也要能翻回重启前那一段。
 * 只给「某一 epoch 的事件」而没有 epoch 清单的话，旧的一段就没有入口了。
 *
 * 排序用的是 epoch 内的 `created_at`（实录到 UTC），**不是事件顺序**——事件顺序只认 `seq`；
 * epoch 之间没有可比的序号（每段都从 0 开始），所以只能按最后写入时刻倒排。
 * 系统时钟被往回调会让这个顺序失真，这一点在技术稿里登记过，不在这里另造时间源。
 */
export type AgentSessionEventEpochSummary = {
  runtimeEpoch: string
  firstSeq: number
  lastSeq: number
  eventCount: number
  startedAt: string
  lastAt: string
}

export function listAgentSessionEventEpochs(
  database: PlatformDatabase,
  query: { sessionId: string }
): AgentSessionEventEpochSummary[] {
  assertLedgerReadable(database.connection)
  const rows = database.connection
    .prepare(
      `select runtime_epoch,
              min(seq) as first_seq,
              max(seq) as last_seq,
              count(*) as event_count,
              min(created_at) as started_at,
              max(created_at) as last_at
         from ${TABLE}
        where session_id = ?
        group by runtime_epoch
        order by max(created_at) desc, runtime_epoch desc`
    )
    .all(query.sessionId) as Array<{
      runtime_epoch: string
      first_seq: number
      last_seq: number
      event_count: number
      started_at: string
      last_at: string
    }>
  return rows.map((row) => ({
    runtimeEpoch: row.runtime_epoch,
    firstSeq: row.first_seq,
    lastSeq: row.last_seq,
    eventCount: row.event_count,
    startedAt: row.started_at,
    lastAt: row.last_at
  }))
}

/**
 * 「这台机器上的过程记录从什么时候开始」——账本版本行的 `updated_at`。
 *
 * 用途只有一个：区分「这个会话从来没记过」和「这个会话早于过程记录上线，当时没有记」。
 * 没有这个基准，两种就不能分开说，而它们对读者是两件事。读不出就返回 null（不猜）。
 */
export function readAgentSessionEventLedgerSince(database: PlatformDatabase): string | null {
  const row = database.connection
    .prepare('select updated_at from agent_platform_state_entries where key = ?')
    .get(AGENT_SESSION_EVENTS_VERSION_KEY) as { updated_at?: string } | undefined
  return typeof row?.updated_at === 'string' && row.updated_at !== '' ? row.updated_at : null
}

/** 一个 epoch 内 `[fromSeq, toSeq]` 两端都含的一段，按 `seq` 升序。 */
export function listAgentSessionEventsBySeqRange(
  database: PlatformDatabase,
  query: { sessionId: string; runtimeEpoch: string; fromSeq: number; toSeq: number }
): AgentSessionEventRecord[] {
  if (!Number.isInteger(query.fromSeq) || !Number.isInteger(query.toSeq) || query.fromSeq > query.toSeq) {
    throw new AgentSessionEventRejectedError('invalid-event', {
      field: 'seq-range',
      fromSeq: query.fromSeq,
      toSeq: query.toSeq
    })
  }
  assertLedgerReadable(database.connection)
  return listByRange(database.connection, query.sessionId, query.runtimeEpoch, query.fromSeq, query.toSeq)
}

function listByRange(
  connection: DatabaseSync,
  sessionId: string,
  runtimeEpoch: string,
  fromSeq?: number,
  toSeq?: number
): AgentSessionEventRecord[] {
  const where = ['session_id = ?', 'runtime_epoch = ?']
  const params: Array<string | number> = [sessionId, runtimeEpoch]
  if (fromSeq !== undefined) {
    where.push('seq >= ?')
    params.push(fromSeq)
  }
  if (toSeq !== undefined) {
    where.push('seq <= ?')
    params.push(toSeq)
  }
  const rows = connection
    .prepare(
      `select ${SELECT_COLUMNS} from ${TABLE}
       where ${where.join(' and ')}
       order by seq asc`
    )
    .all(...params) as EventRow[]
  return rows.map(mapEventRow)
}

