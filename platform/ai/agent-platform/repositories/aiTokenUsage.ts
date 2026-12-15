import type { DatabaseSync } from 'node:sqlite'

import type { AgentPlatformDatabase } from '../db/createAgentPlatformDatabase'

/**
 * `ai_token_usage` 的唯一写口与读口（殿稿 §14.2/§14.3；Chief 2026-12-10 点头）。
 *
 * **为什么要有这层而不是让调用方自己 insert**：表上挂着三条 CHECK（三态、absent 必须四个 token 列全 NULL、
 * ok 必须带 reported_by 与 total）。直接在 SQLite 上撞 CHECK，得到的是 `constraint failed` 这种分不清
 * 「写错了」还是「库坏了」的错；而且最危险的错法——把 absent 记成 0——**能写进去**（0 是合法整数），
 * 事后在成本报表里与「真的用了 0」分不开。所以三态在类型上就分开，写口再按类型拒绝。
 *
 * 两条口径跟着类型走，不留给调用方记：
 * - token 只许用供应商/运行时报的 usage；`absent` 与 `failed` 都不许记 0，也不许用字节数或本地 tokenizer 换算；
 * - `events` / `tool_calls` 的 0 是事实（这一回合确实没调工具），只有不知道才 NULL。
 */

export const aiTokenUsageUnits = ['model-call', 'agent-turn'] as const
export type AiTokenUsageUnit = (typeof aiTokenUsageUnits)[number]

export const aiTokenUsageTaskKinds = ['analysis', 'briefing', 'channel-reply', 'dispatch', 'other'] as const
export type AiTokenUsageTaskKind = (typeof aiTokenUsageTaskKinds)[number]

export type AiTokenUsageState =
  /** 供应商/运行时报了数：`totalTokens` 必须有；分了 prompt/completion 才填，没分就留空，不做比例拆分。 */
  | Readonly<{
    state: 'ok'
    reportedBy: 'provider' | 'dsbot-usage'
    totalTokens: number
    promptTokens?: number | null
    completionTokens?: number | null
    cachedTokens?: number | null
  }>
  /** 拿不到（含原因）：**不是 0**。 */
  | Readonly<{ state: 'absent'; reason: 'provider-omitted' | 'runtime-omits-usage' }>
  /** 取数失败（含错误码）：同样不是 0。 */
  | Readonly<{ state: 'failed'; reason: string }>

export type AiTokenUsageInput = Readonly<{
  /** 调用/回合唯一键；同一件事重试时用同一个 id → 第二次是 `duplicate`，不会多记一行。 */
  id: string
  /** UTC ISO：调用发生的时刻。 */
  at: string
  unit: AiTokenUsageUnit
  taskKind: AiTokenUsageTaskKind
  taskId?: string | null
  botId?: string | null
  actorKey?: string | null
  runId?: string | null
  workKey?: string | null
  traceId?: string | null
  providerId: string
  modelId: string
  durationMs?: number | null
  events?: number | null
  toolCalls?: number | null
  usage: AiTokenUsageState
  createdAt?: string
}>

export type AiTokenUsageRejectedCode =
  | 'invalid-unit'
  | 'invalid-task-kind'
  | 'invalid-time'
  | 'invalid-token-count'
  | 'invalid-usage-reason'
  | 'invalid-usage-state'

export class AiTokenUsageRejected extends Error {
  constructor(readonly code: AiTokenUsageRejectedCode, detail?: string) {
    super(`ai-token-usage-rejected: ${code}${detail === undefined ? '' : ` (${detail})`}`)
    this.name = 'AiTokenUsageRejected'
  }
}

const TABLE = 'ai_token_usage'

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0

/** 三态翻译成一行；任何一档写错都在这里拒绝，不落到 SQLite 的 CHECK 上去猜。 */
function toColumns(usage: AiTokenUsageState): {
  promptTokens: number | null; completionTokens: number | null; totalTokens: number | null
  cachedTokens: number | null; usageState: 'ok' | 'absent' | 'failed'; usageReason: string | null
  reportedBy: 'provider' | 'dsbot-usage' | null
} {
  if (usage.state === 'ok') {
    if (!isCount(usage.totalTokens)) throw new AiTokenUsageRejected('invalid-token-count', 'totalTokens')
    for (const [name, value] of [['promptTokens', usage.promptTokens], ['completionTokens', usage.completionTokens],
      ['cachedTokens', usage.cachedTokens]] as const) {
      if (value !== undefined && value !== null && !isCount(value)) {
        throw new AiTokenUsageRejected('invalid-token-count', name)
      }
    }
    return {
      promptTokens: usage.promptTokens ?? null,
      completionTokens: usage.completionTokens ?? null,
      totalTokens: usage.totalTokens,
      cachedTokens: usage.cachedTokens ?? null,
      usageState: 'ok',
      usageReason: null,
      reportedBy: usage.reportedBy
    }
  }
  // absent / failed：四个 token 列必须全空——它们不是 0，是「没有」。
  if (typeof usage.reason !== 'string' || usage.reason.length === 0) {
    throw new AiTokenUsageRejected('invalid-usage-reason', usage.state)
  }
  return {
    promptTokens: null, completionTokens: null, totalTokens: null, cachedTokens: null,
    usageState: usage.state, usageReason: usage.reason, reportedBy: null
  }
}

/**
 * 写一行。**幂等**：同 `id` 再写一次返回 `duplicate` 且不改已有行（重试不该多记一行账）。
 * 写失败（库坏了、被锁）只能由调用方决定怎么记——它不该让已经拿到的工具结果变成失败。
 */
export function recordAiTokenUsage(
  database: AgentPlatformDatabase,
  input: AiTokenUsageInput
): Readonly<{ state: 'inserted' | 'duplicate' }> {
  if (!aiTokenUsageUnits.includes(input.unit)) throw new AiTokenUsageRejected('invalid-unit', String(input.unit))
  if (!aiTokenUsageTaskKinds.includes(input.taskKind)) {
    throw new AiTokenUsageRejected('invalid-task-kind', String(input.taskKind))
  }
  if (Number.isNaN(Date.parse(input.at)) || Number.isNaN(Date.parse(input.createdAt ?? input.at))) {
    throw new AiTokenUsageRejected('invalid-time')
  }
  const usage = toColumns(input.usage)
  // **只忽略主键冲突**：`insert or ignore` 会把 CHECK/NOT NULL 违反也一起吞掉，
  // 表现为「写坏了却报 duplicate」——那是把一条坏账当成已经记过。所以用带冲突目标的 upsert。
  const changes = database.connection.prepare(`insert into ${TABLE} (
      id, at, unit, task_kind, task_id, bot_id, actor_key, run_id, work_key, trace_id,
      provider_id, model_id, prompt_tokens, completion_tokens, total_tokens, cached_tokens,
      duration_ms, events, tool_calls, usage_state, usage_reason, reported_by, created_at
    ) values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    on conflict(id) do nothing`).run(
    input.id,
    input.at,
    input.unit,
    input.taskKind,
    input.taskId ?? null,
    input.botId ?? null,
    input.actorKey ?? null,
    input.runId ?? null,
    input.workKey ?? null,
    input.traceId ?? null,
    input.providerId,
    input.modelId,
    usage.promptTokens,
    usage.completionTokens,
    usage.totalTokens,
    usage.cachedTokens,
    input.durationMs ?? null,
    input.events ?? null,
    input.toolCalls ?? null,
    usage.usageState,
    usage.usageReason,
    usage.reportedBy,
    input.createdAt ?? input.at
  ).changes
  return { state: Number(changes) === 1 ? 'inserted' : 'duplicate' }
}

export type AiTokenUsageRow = Readonly<{
  id: string
  at: string
  unit: AiTokenUsageUnit
  taskKind: AiTokenUsageTaskKind
  botId: string | null
  taskId: string | null
  totalTokens: number | null
  usageState: 'ok' | 'absent' | 'failed'
}>

export function listAiTokenUsage(
  database: AgentPlatformDatabase,
  query: Readonly<{ from: string; to?: string; botId?: string; limit?: number }>
): AiTokenUsageRow[] {
  const where = ['at >= ?']
  const params: Array<string | number> = [query.from]
  if (query.to !== undefined) {
    where.push('at <= ?')
    params.push(query.to)
  }
  if (query.botId !== undefined) {
    where.push('bot_id = ?')
    params.push(query.botId)
  }
  const rows = database.connection.prepare(`select id, at, unit, task_kind, bot_id, task_id, total_tokens, usage_state
      from ${TABLE} where ${where.join(' and ')} order by at asc, id asc limit ?`)
    .all(...params, Math.max(1, Math.min(query.limit ?? 500, 5_000))) as Array<Record<string, unknown>>
  return rows.map((row) => ({
    id: String(row.id), at: String(row.at), unit: row.unit as AiTokenUsageUnit,
    taskKind: row.task_kind as AiTokenUsageTaskKind, botId: (row.bot_id as string | null) ?? null,
    taskId: (row.task_id as string | null) ?? null, totalTokens: (row.total_tokens as number | null) ?? null,
    usageState: row.usage_state as 'ok' | 'absent' | 'failed'
  }))
}

/**
 * 区间汇总：**三态分开报，不许并成一个数**。
 * `totalTokens` 只累加 `ok` 行；`absent` / `failed` 各自计数——拿不到的调用不能被算成「花了 0」。
 */
export function summarizeAiTokenUsage(
  database: AgentPlatformDatabase,
  query: Readonly<{ from: string; to?: string }>
): Readonly<{ calls: number; totalTokens: number; absent: number; failed: number }> {
  const where = ['at >= ?']
  const params: string[] = [query.from]
  if (query.to !== undefined) {
    where.push('at <= ?')
    params.push(query.to)
  }
  const row = database.connection.prepare(`select
      count(*) calls,
      coalesce(sum(case when usage_state = 'ok' then total_tokens else 0 end), 0) total_tokens,
      coalesce(sum(case when usage_state = 'absent' then 1 else 0 end), 0) absent,
      coalesce(sum(case when usage_state = 'failed' then 1 else 0 end), 0) failed
    from ${TABLE} where ${where.join(' and ')}`).get(...params) as
    { calls: number; total_tokens: number; absent: number; failed: number }
  return { calls: Number(row.calls), totalTokens: Number(row.total_tokens), absent: Number(row.absent),
    failed: Number(row.failed) }
}

/**
 * 聚合读口（Chief 2026-12-10）：按「一件工作 / 一只角色 / 一天」三个维度给同一份结构。
 *
 * 三条不许违反的口径：
 * - **absent 与 failed 不算 0**：`totalTokens` 只累加 `ok` 行；一条 ok 都没有时它是 `null`，不是 0；
 * - **三列拿不到就留 null**：prompt/completion/cached 只在**真有行报过**的时候给数，否则 null（不补零）；
 * - **混态要显式**：既有 ok 又有 absent/failed（或 absent 与 failed 混在一起）→ `usageState='mixed'`，
 *   不让调用方把「一半有数」当成「全有数」。
 *
 * 返回 `null` 表示**这个范围里一行记录都没有**——那是「没有这件事的记录」，与「usage 拿不到」是两件事。
 */
export type AiTokenUsageTotals = Readonly<{
  calls: number
  okCalls: number
  absentCalls: number
  failedCalls: number
  /** 只累加 ok 行；没有 ok 行时是 null（不是 0）。 */
  totalTokens: number | null
  promptTokens: number | null
  completionTokens: number | null
  cacheReadTokens: number | null
  usageState: 'ok' | 'absent' | 'failed' | 'mixed'
}>

type TotalsRow = {
  calls: number
  ok_calls: number
  absent_calls: number
  failed_calls: number
  total: number | null
  prompt: number | null
  completion: number | null
  cached: number | null
  prompt_rows: number
  completion_rows: number
  cached_rows: number
}

function totals(rows: TotalsRow): AiTokenUsageTotals | null {
  if (Number(rows.calls) === 0) return null
  const okCalls = Number(rows.ok_calls)
  const absentCalls = Number(rows.absent_calls)
  const failedCalls = Number(rows.failed_calls)
  const usageState: AiTokenUsageTotals['usageState'] =
    okCalls === Number(rows.calls) ? 'ok'
      : absentCalls === Number(rows.calls) ? 'absent'
        : failedCalls === Number(rows.calls) ? 'failed'
          : 'mixed'
  return Object.freeze({
    calls: Number(rows.calls),
    okCalls,
    absentCalls,
    failedCalls,
    totalTokens: okCalls === 0 ? null : Number(rows.total ?? 0),
    promptTokens: Number(rows.prompt_rows) === 0 ? null : Number(rows.prompt ?? 0),
    completionTokens: Number(rows.completion_rows) === 0 ? null : Number(rows.completion ?? 0),
    cacheReadTokens: Number(rows.cached_rows) === 0 ? null : Number(rows.cached ?? 0),
    usageState
  })
}

const TOTALS_COLUMNS = `count(*) calls,
  sum(case when usage_state = 'ok' then 1 else 0 end) ok_calls,
  sum(case when usage_state = 'absent' then 1 else 0 end) absent_calls,
  sum(case when usage_state = 'failed' then 1 else 0 end) failed_calls,
  sum(case when usage_state = 'ok' then total_tokens else 0 end) total,
  sum(case when usage_state = 'ok' then prompt_tokens end) prompt,
  sum(case when usage_state = 'ok' then completion_tokens end) completion,
  sum(case when usage_state = 'ok' then cached_tokens end) cached,
  count(case when usage_state = 'ok' and prompt_tokens is not null then 1 end) prompt_rows,
  count(case when usage_state = 'ok' and completion_tokens is not null then 1 end) completion_rows,
  count(case when usage_state = 'ok' and cached_tokens is not null then 1 end) cached_rows`

function totalsWhere(database: AgentPlatformDatabase, where: string, params: Array<string | number>) {
  const row = database.connection.prepare(`select ${TOTALS_COLUMNS} from ${TABLE} where ${where}`)
    .get(...params) as TotalsRow | undefined
  return row === undefined ? null : totals(row)
}

/** 按一件工作聚合：`work_key` 命中即可（ask_bot 那类同时把 `work_key` 记成 `askbot:<requestKey>`）。 */
export function summarizeAiTokenUsageByWork(
  database: AgentPlatformDatabase,
  query: Readonly<{ workKey: string }>
): AiTokenUsageTotals | null {
  return totalsWhere(database, 'work_key = ?', [query.workKey])
}

/** 按一只角色聚合（时间窗两端都含，UTC ISO）。 */
export function summarizeAiTokenUsageByBot(
  database: AgentPlatformDatabase,
  query: Readonly<{ botId: string; from: string; to?: string }>
): AiTokenUsageTotals | null {
  const where = ['bot_id = ?', 'at >= ?']
  const params: Array<string | number> = [query.botId, query.from]
  if (query.to !== undefined) {
    where.push('at <= ?')
    params.push(query.to)
  }
  return totalsWhere(database, where.join(' and '), params)
}

/** 按 UTC 自然日聚合；`day` 形如 `2026-12-10`（日界按 UTC，不按读者时区——记账口径是 UTC）。 */
export function summarizeAiTokenUsageByDay(
  database: AgentPlatformDatabase,
  query: Readonly<{ day: string }>
): AiTokenUsageTotals | null {
  // 形状对不代表是真实日期（2026-13-40 也过正则）：解析不出来就按「没有这一天」处理，不抛。
  if (!/^\d{4}-\d{2}-\d{2}$/.test(query.day)) return null
  const start = `${query.day}T00:00:00.000Z`
  const startMs = Date.parse(start)
  if (Number.isNaN(startMs)) return null
  const next = new Date(startMs + 24 * 60 * 60 * 1000).toISOString()
  return totalsWhere(database, 'at >= ? and at < ?', [start, next])
}

/** 表在不在（读侧判据用：老库没跑过 0056 时，调用方要能说「没有账本」而不是「账是 0」）。 */
export function aiTokenUsageTableExists(connection: DatabaseSync): boolean {
  return connection.prepare("select 1 as present from sqlite_master where type = 'table' and name = ?")
    .get(TABLE) !== undefined
}
