import type { DatabaseSync } from 'node:sqlite'

import { WORK_LOG_ANALYSIS_SUMMARY_KEY, workLogPolicy } from '@platform/agent-hall/contracts/workLog'

import type { AnalysisSummary, Prediction, TimelineEntry } from '../contracts/analysisOutput'

/**
 * 结论正文的新落点读口（S5 §9.5）：`AnalysisSummary` 整份在成功那条工作记录行的
 * `payload_json.analysisSummary` 里，按运行 / 摘要 id / 组版本三问读同一个落点。
 *
 * 只读工作记录表，不读 `mi_analysis_summaries`——旧表退役后这里就是唯一入口。
 * 三列（`run_id` / `event_group_id` / `conclusion_version`）由唯一写入入口从行内容派生，
 * 查询走列与索引，不扫 JSON。
 */
type Row = Record<string, unknown>

/**
 * 从一行工作记录里取出结论：行不存在＝`undefined`（没有），行在但载荷读不出＝`unparsable`
 * （读不到）——两种失败必须分得开。
 */
export type StoredAnalysisSummary =
  | Readonly<{ state: 'ok'; summary: Readonly<Record<string, unknown>> }>
  | Readonly<{ state: 'unparsable' }>

function summaryOfRow(row: Row): StoredAnalysisSummary | undefined {
  let payload: unknown
  try {
    payload = JSON.parse(String(row.payload_json))
  } catch {
    return Object.freeze({ state: 'unparsable' as const })
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return Object.freeze({ state: 'unparsable' as const })
  }
  const value = (payload as Readonly<Record<string, unknown>>)[WORK_LOG_ANALYSIS_SUMMARY_KEY]
  if (value === undefined) return undefined
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return Object.freeze({ state: 'unparsable' as const })
  }
  return Object.freeze({ state: 'ok' as const, summary: value as Readonly<Record<string, unknown>> })
}

/**
 * 按运行读结论摘要对象（S5 §9.5）。
 *
 * `provided` 给写点用：成功行还没落库时内容 provider 要把这一跑的结论直接带进来；
 * 不给则按 `run_id` 读已经落好的成功行。不读旧摘要表。
 */
export function readStoredAnalysisSummaryByRun(
  database: DatabaseSync,
  runId: string,
  provided?: Readonly<Record<string, unknown>>
): StoredAnalysisSummary | undefined {
  if (provided !== undefined) return Object.freeze({ state: 'ok' as const, summary: provided })
  const row = database
    .prepare(`select payload_json from ${workLogPolicy.table} where run_id = ? and status = 'succeeded' order by seq desc limit 1`)
    .get(runId) as Row | undefined
  return row === undefined ? undefined : summaryOfRow(row)
}

export function readAnalysisSummaryByRun(
  database: DatabaseSync,
  runId: string,
  provided?: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> | undefined {
  let stored: StoredAnalysisSummary | undefined
  try {
    stored = readStoredAnalysisSummaryByRun(database, runId, provided)
  } catch {
    // 读者只问「有没有正文」：库读不到按没有处理（要区分「读不到」的调用方用
    // `readStoredAnalysisSummaryByRun`，它不吞错）。
    return undefined
  }
  return stored?.state === 'ok' ? stored.summary : undefined
}

export function readAnalysisSummaryById(
  database: DatabaseSync,
  summaryId: string
): Readonly<Record<string, unknown>> | undefined {
  const row = database
    .prepare(
      `select payload_json from ${workLogPolicy.table}
        where json_extract(payload_json, '$.${WORK_LOG_ANALYSIS_SUMMARY_KEY}.id') = ?
        order by seq desc limit 1`
    )
    .get(summaryId) as Row | undefined
  const stored = row === undefined ? undefined : summaryOfRow(row)
  return stored?.state === 'ok' ? stored.summary : undefined
}

/**
 * 组里「当前结论」的摘要 id（S5 §9.5）：这一组最新一条 succeeded 日志行的结论。
 * `current_summary_id` 指针退役后，读口现算这一格。
 */
export function currentConclusionIdOf(database: DatabaseSync, eventGroupId: string): string | null {
  const row = database
    .prepare(
      `select json_extract(payload_json, '$.${WORK_LOG_ANALYSIS_SUMMARY_KEY}.id') as id
         from ${workLogPolicy.table}
        where event_group_id = ? and status = 'succeeded'
        order by conclusion_version desc, occurred_at desc, seq desc limit 1`
    )
    .get(eventGroupId) as Row | undefined
  return typeof row?.id === 'string' ? row.id : null
}

/**
 * 预测读口（S5 §9.5 后无预测表）：从结论 payload 的 `scenarios` 与 `invalidation` 派生。
 * `horizonEnd` 已在结论落库时算好，这里不再拿期限映射表重算第二遍。
 */
export function predictionsOfConclusion(database: DatabaseSync, summaryId: string): readonly Prediction[] {
  const summary = readAnalysisSummaryById(database, summaryId)
  if (summary === undefined) return []
  const scenarios = Array.isArray(summary.scenarios) ? summary.scenarios : []
  const invalidations = Array.isArray(summary.invalidation) ? summary.invalidation : []
  const createdAt = typeof summary.createdAt === 'string' ? summary.createdAt : ''
  const catalysts = Array.isArray(summary.nextCatalysts) ? summary.nextCatalysts : []
  const firstCatalyst = catalysts[0]
  const nextCatalyst = firstCatalyst !== null && typeof firstCatalyst === 'object' &&
    typeof (firstCatalyst as Record<string, unknown>).statement === 'string'
    ? String((firstCatalyst as Record<string, unknown>).statement)
    : null
  const entries: Prediction[] = []
  scenarios.forEach((scenario, index) => {
    if (scenario === null || typeof scenario !== 'object') return
    const value = scenario as Record<string, unknown>
    const invalidation = invalidations[index] as Record<string, unknown> | undefined
    const horizonEnd = typeof invalidation?.horizonEnd === 'string' ? invalidation.horizonEnd : createdAt
    entries.push({
      id: `derived:${summaryId}:${index}`,
      schemaVersion: 1,
      summaryId,
      asset: value.asset as Prediction['asset'],
      horizonStart: createdAt,
      horizonEnd,
      baseCase: typeof value.baseCase === 'string' ? value.baseCase : '',
      conditions: Array.isArray(value.conditions)
        ? value.conditions.filter((condition): condition is string => typeof condition === 'string')
        : [],
      invalidation: typeof invalidation?.text === 'string'
        ? invalidation.text
        : typeof value.invalidation === 'string' ? value.invalidation : '',
      nextCatalyst,
      status: 'pending',
      verificationDueAt: horizonEnd,
      createdAt
    } as Prediction)
  })
  return entries
}

/**
 * 最近若干条成功结论（旧 `listTimeline` 的替代读口）：只从工作记录的结论成功行派生，
 * 字段形状与旧 `TimelineEntry` 一致（`analysis` / `published` / `summaryRef` / `direction`）。
 * 旧时间轴/摘要表退役后，日报、立即分析与 agent 读口都读这一个落点。
 */
export function recentConclusionEntries(
  database: DatabaseSync,
  input: Readonly<{ limit?: number }> = {}
): readonly TimelineEntry[] {
  const requested = Number.isSafeInteger(input.limit) ? Number(input.limit) : 50
  const limit = Math.max(1, Math.min(100, requested))
  const rows = database
    .prepare(
      `select id, event_group_id, run_id, occurred_at, title_key, payload_json
         from ${workLogPolicy.table}
        where status = 'succeeded'
          and json_extract(payload_json, '$.${WORK_LOG_ANALYSIS_SUMMARY_KEY}.id') is not null
        order by occurred_at desc, id desc limit ?`
    )
    .all(limit) as Row[]
  return rows.map(conclusionEntryOf)
}

function conclusionEntryOf(row: Row): TimelineEntry {
  const payload = JSON.parse(String(row.payload_json)) as Readonly<Record<string, unknown>>
  const summary = payload[WORK_LOG_ANALYSIS_SUMMARY_KEY] as Readonly<Record<string, unknown>> | undefined
  const conclusion = summary?.conclusion as Readonly<Record<string, unknown>> | undefined
  return {
    id: String(row.id),
    schemaVersion: 1,
    eventGroupId: String(row.event_group_id ?? ''),
    analysisRunId: row.run_id === null || row.run_id === undefined ? null : String(row.run_id),
    kind: 'analysis',
    status: 'published',
    occurredAt: String(row.occurred_at),
    summaryRef: typeof summary?.id === 'string' ? summary.id : null,
    safeTitle: String(row.title_key),
    safeExcerpt: typeof conclusion?.summary === 'string' ? conclusion.summary : null,
    direction: (conclusion?.direction as TimelineEntry['direction']) ?? null,
    version: typeof summary?.version === 'number' ? summary.version : 0
  }
}

function parseConclusion(row: Row | undefined): AnalysisSummary | undefined {
  if (row === undefined) return undefined
  const stored = summaryOfRow(row)
  return stored?.state === 'ok' ? (stored.summary as AnalysisSummary) : undefined
}

export type ConclusionStore = Readonly<{
  getConclusionForRun: (runId: string) => AnalysisSummary | undefined
  getConclusionById: (summaryId: string) => AnalysisSummary | undefined
  getLatestConclusionForGroup: (eventGroupId: string) => AnalysisSummary | undefined
  latestConclusionVersion: (eventGroupId: string) => number
}>

export function createConclusionStore(database: DatabaseSync): ConclusionStore {
  return Object.freeze({
    getConclusionForRun(runId: string) {
      const row = database
        .prepare(`select payload_json from ${workLogPolicy.table} where run_id = ? and status = 'succeeded' order by seq desc limit 1`)
        .get(runId) as Row | undefined
      return parseConclusion(row)
    },
    getConclusionById(summaryId: string) {
      const row = database
        .prepare(
          `select payload_json from ${workLogPolicy.table}
            where json_extract(payload_json, '$.${WORK_LOG_ANALYSIS_SUMMARY_KEY}.id') = ?
            order by seq desc limit 1`
        )
        .get(summaryId) as Row | undefined
      return parseConclusion(row)
    },
    getLatestConclusionForGroup(eventGroupId: string) {
      const row = database
        .prepare(
          `select payload_json from ${workLogPolicy.table}
            where event_group_id = ? and status = 'succeeded'
            order by conclusion_version desc, occurred_at desc, seq desc limit 1`
        )
        .get(eventGroupId) as Row | undefined
      return parseConclusion(row)
    },
    latestConclusionVersion(eventGroupId: string) {
      const row = database
        .prepare(`select max(conclusion_version) as version from ${workLogPolicy.table} where event_group_id = ?`)
        .get(eventGroupId) as Row | undefined
      return Number(row?.version ?? 0)
    }
  })
}
