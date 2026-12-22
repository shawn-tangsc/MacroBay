import type { DatabaseSync } from 'node:sqlite'

import { WORK_LOG_ANALYSIS_SUMMARY_KEY, workLogPolicy } from '@platform/agent-hall/contracts/workLog'

import type { AnalysisSummary } from '../contracts/analysisOutput'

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
