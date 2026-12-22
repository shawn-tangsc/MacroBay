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

function parseConclusion(row: Row | undefined): AnalysisSummary | undefined {
  if (row === undefined) return undefined
  try {
    const payload = JSON.parse(String(row.payload_json)) as Readonly<Record<string, unknown>>
    const value = payload[WORK_LOG_ANALYSIS_SUMMARY_KEY]
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as AnalysisSummary)
      : undefined
  } catch {
    return undefined
  }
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
