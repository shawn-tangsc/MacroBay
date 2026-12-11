import type { DatabaseSync } from 'node:sqlite'

import { fearGreedWorkLogContent, type FearGreedWorkLogFact } from '../analysis/fearGreedWorkLogContent'

/**
 * 寅虎那一行的**运行级**入口（Chief 2026-12-11）：给写点层一行调用就能拿到本跑的内容。
 *
 * 只认 `module_id = 'fear-greed'` 的运行：别人的运行返回 `undefined`，由写点层通用推导兜住，
 * 本线不在别人的记录上编内容。
 *
 * 只有**本跑已经落了摘要**才返回内容：成功那一行与摘要在同一个事务里写，这时读到的正是刚落的
 * `facts`；`running` 那一行还没有摘要，返回 `undefined` 是诚实的——那时连读数都还没冻。
 * 读库失败同样返回 `undefined`，绝不把写日志变成分析的前置（记录是事后事实）。
 */
export type FearGreedRunWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, unknown>>
}>

export function fearGreedWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string
): FearGreedRunWorkLogContent | undefined {
  try {
    const run = database.prepare('select module_id from mi_analysis_runs where id = ?').get(runId) as { module_id?: string | null } | undefined
    if (run?.module_id !== 'fear-greed') return undefined
    const row = database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by version desc limit 1').get(runId) as { payload_json?: string | null } | undefined
    if (row?.payload_json === undefined || row.payload_json === null) return undefined
    const summary = JSON.parse(String(row.payload_json)) as { facts?: unknown }
    const facts: FearGreedWorkLogFact[] = (Array.isArray(summary.facts) ? summary.facts : []).flatMap((entry) => {
      if (entry === null || typeof entry !== 'object') return []
      const fact = entry as Record<string, unknown>
      if (typeof fact.metric !== 'string') return []
      return [{ metric: fact.metric, value: typeof fact.value === 'number' || typeof fact.value === 'string' ? fact.value : null }]
    })
    return fearGreedWorkLogContent(facts)
  } catch {
    return undefined
  }
}
