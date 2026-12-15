import type { DatabaseSync } from 'node:sqlite'

import {
  ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE,
  analysisWorkLogContent,
  type AnalysisWorkLogContent,
  type AnalysisWorkLogReading
} from './analysisWorkLogContent'

/**
 * 殿上「戌狗 · 永续持仓 / 资金费率」运行行（`ai-action`）的对象与摘要（Chief 2026-12-11）。
 *
 * 内容推导早在 `analysisWorkLogContent` 里写好了，但**没人把它接到写点**：写点只走通用推导，
 * 于是殿上读到的是裸类型，或者是一句具名占位。这里补的就是那条线：
 *
 * - 只认自己这两条线的运行（`funding-rate` / `open-interest`），别人的运行返回 `undefined`，
 *   写点照旧走通用推导——不替别人的记录编内容；
 * - 读数只取**这次运行自己快照里**的读数；结论只用这次运行自己的 `conclusion.summary`；
 * - 读数读不到时**不写任何具名占位**（Chief 2026-12-11）：对象留空、`payload.completeness`
 *   记 `no-reading`，让「没读到」这件事在库里是一个字段，而不是一句会被人当成内容的句子。
 */

export type AnalysisWorkLogRunContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, unknown>>
}>

const OWNED_MODULES = new Set(['funding-rate', 'open-interest'])

export function analysisWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string
): AnalysisWorkLogRunContent | undefined {
  const run = database.prepare(
    'select module_id, snapshot_id, trigger_key from mi_analysis_runs where id = ? limit 1'
  ).get(runId) as Record<string, unknown> | undefined
  if (run === undefined) return undefined
  const moduleId = typeof run.module_id === 'string' ? run.module_id : ''
  if (!OWNED_MODULES.has(moduleId)) return undefined

  const snapshotId = typeof run.snapshot_id === 'string' ? run.snapshot_id : ''
  const readings = snapshotId === '' ? [] : readingsOf(database, snapshotId)
  const conclusion = conclusionOf(database, runId)
  const content = analysisWorkLogContent({
    moduleId,
    readings,
    ...(conclusion === undefined ? {} : { conclusion })
  })
  return withoutNamedPlaceholder(content)
}

/**
 * 内容函数在「没读到」时返回的是一句具名占位。**库里不许出现它**：换成空的作者字段 +
 * `completeness`，读者面上由写点/殿按缺口渲染，而不是把「这次没读到」当成一次真实读数。
 */
function withoutNamedPlaceholder(content: AnalysisWorkLogContent): AnalysisWorkLogRunContent {
  if (content.titleParams.object !== ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE) {
    return { titleParams: content.titleParams, payload: content.payload }
  }
  return Object.freeze({
    titleParams: Object.freeze({}),
    payload: Object.freeze({ completeness: 'no-reading' as const })
  })
}

/** 这次运行自己快照里的读数：只取本线认的那几个指标，别的模块的事实一律不过手。 */
function readingsOf(database: DatabaseSync, snapshotId: string): readonly AnalysisWorkLogReading[] {
  const snapshot = database.prepare('select facts_json from mi_analysis_snapshots where id = ? limit 1').get(snapshotId) as Record<string, unknown> | undefined
  if (snapshot === undefined || typeof snapshot.facts_json !== 'string') return []
  let facts: unknown
  try {
    facts = JSON.parse(snapshot.facts_json)
  } catch {
    return []
  }
  if (!Array.isArray(facts)) return []
  return facts.flatMap((entry): AnalysisWorkLogReading[] => {
    if (entry === null || typeof entry !== 'object') return []
    const fact = entry as Record<string, unknown>
    if (typeof fact.metric !== 'string') return []
    const subject = typeof fact.subject === 'string' ? fact.subject : null
    const value = typeof fact.value === 'number' && Number.isFinite(fact.value) ? fact.value : typeof fact.value === 'string' ? fact.value : null
    return [{ metric: fact.metric, value, subject }]
  })
}

/** 结论只用这次运行自己的那句；读不到就不拼第二行，不拿别的运行凑。 */
function conclusionOf(database: DatabaseSync, runId: string): Readonly<{ summary?: string }> | undefined {
  const row = database.prepare(
    'select payload_json from mi_analysis_summaries where analysis_run_id = ? order by created_at desc limit 1'
  ).get(runId) as Record<string, unknown> | undefined
  if (row === undefined || typeof row.payload_json !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(row.payload_json)
    if (parsed === null || typeof parsed !== 'object') return undefined
    const conclusion = (parsed as Record<string, unknown>).conclusion
    if (typeof conclusion !== 'object' || conclusion === null) return undefined
    const summary = (conclusion as Record<string, unknown>).summary
    return typeof summary === 'string' && summary.trim() !== '' ? { summary } : undefined
  } catch {
    return undefined
  }
}
