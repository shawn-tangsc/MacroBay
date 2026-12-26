import type { DatabaseSync } from 'node:sqlite'

/** 分析运行行上写工作记录所需的事实（只读分析库，不碰工作记录表）。 */
export type AnalysisRunFacts = Readonly<{
  id: string
  triggerKey: string
  moduleId: string | null
  analysisKind: string | null
  /** 列缺席（旧库）时不带这个属性，调用方据此走旧作者兼容；null＝新行未绑定。 */
  assignedAuthorAgentId?: string | null
  startedAt: string | null
  queuedAt: string
}>

export function readAnalysisRunFacts(database: DatabaseSync, runId: string): AnalysisRunFacts | undefined {
  let row: Record<string, unknown> | undefined
  try {
    row = database.prepare('select * from mi_analysis_runs where id=?').get(runId) as Record<string, unknown> | undefined
  } catch (error) {
    // 没有分析运行表＝没有运行事实可读；不把「没有这张表」当读失败炸掉殿的读口/流水。
    if (error instanceof Error && error.message.includes('no such table')) return undefined
    throw error
  }
  if (row === undefined) return undefined
  return {
    id: typeof row.id === 'string' ? row.id : String(row.id ?? runId),
    triggerKey: typeof row.trigger_key === 'string' ? row.trigger_key : '',
    moduleId: typeof row.module_id === 'string' ? row.module_id : null,
    analysisKind: typeof row.analysis_kind === 'string' ? row.analysis_kind : null,
    ...(Object.prototype.hasOwnProperty.call(row, 'assigned_author_agent_id')
      ? { assignedAuthorAgentId: typeof row.assigned_author_agent_id === 'string' ? row.assigned_author_agent_id : null }
      : {}),
    startedAt: typeof row.started_at === 'string' ? row.started_at : null,
    queuedAt: typeof row.queued_at === 'string' ? row.queued_at : ''
  }
}

/** 规则触发引起的运行与触发行共用 `trigger:<账本行 id>`；否则用 `run:<runId>`。 */
export function analysisWorkKeyForRun(database: DatabaseSync, runId: string): string {
  const row = database
    .prepare('select id from mi_analysis_trigger_ledger where analysis_run_id=? order by created_at desc, id desc limit 1')
    .get(runId) as Record<string, unknown> | undefined
  return row === undefined ? `run:${runId}` : `trigger:${String(row.id)}`
}
