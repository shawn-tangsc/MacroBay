import type { DatabaseSync } from 'node:sqlite'

/** 分析运行行上写工作记录所需的事实（只读分析库，不碰工作记录表）。 */
export type AnalysisRunFacts = Readonly<{
  id: string
  triggerKey: string
  moduleId: string | null
  startedAt: string | null
  queuedAt: string
}>

export function readAnalysisRunFacts(database: DatabaseSync, runId: string): AnalysisRunFacts | undefined {
  const row = database
    .prepare('select id,trigger_key,module_id,started_at,queued_at from mi_analysis_runs where id=?')
    .get(runId) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  return {
    id: String(row.id),
    triggerKey: String(row.trigger_key),
    moduleId: row.module_id === null ? null : String(row.module_id),
    startedAt: row.started_at === null ? null : String(row.started_at),
    queuedAt: String(row.queued_at)
  }
}

/** 规则触发引起的运行与触发行共用 `trigger:<账本行 id>`；否则用 `run:<runId>`。 */
export function analysisWorkKeyForRun(database: DatabaseSync, runId: string): string {
  const row = database
    .prepare('select id from mi_analysis_trigger_ledger where analysis_run_id=? order by created_at desc, id desc limit 1')
    .get(runId) as Record<string, unknown> | undefined
  return row === undefined ? `run:${runId}` : `trigger:${String(row.id)}`
}
