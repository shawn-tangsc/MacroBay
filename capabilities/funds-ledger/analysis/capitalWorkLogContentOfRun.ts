import type { DatabaseSync } from 'node:sqlite'

import { capitalWorkLogContent, type CapitalWorkLogFact } from './capitalWorkLogContent'
import { CAPITAL_SIGNAL_TRIGGER_PREFIX } from './capitalTriggerKeys'

/**
 * 殿上「未羊 · 资金面」运行行（`ai-action`）的对象与摘要（Chief 2026-12-11）。
 *
 * 与辰龙那份（`dragonWorkLogContentOfRun`）同一个形状、同一个调用点：写点拿到 `undefined`
 * 就退回通用推导，拿到就写进 `title_params_json` / `payload_json`。
 *
 * 三条边界：
 * 1. **只认资金面的触发键**：别的模块的运行返回 `undefined`——不替别人的记录编内容；
 * 2. **只用这次运行自己快照里的读数**：快照读不到就交给内容函数的「这次没读到」分支，不造数；
 * 3. **一条记录一个指标**、金额与松紧都由 `capitalWorkLogContent` 一处决定，这里只取数与解析。
 */
export function capitalWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string
): Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }> | undefined {
  const row = database.prepare(
    'select trigger_key, module_id, snapshot_id from mi_analysis_runs where id = ? limit 1'
  ).get(runId) as Record<string, unknown> | undefined
  if (row === undefined) return undefined
  const triggerKey = typeof row.trigger_key === 'string' ? row.trigger_key : ''
  const moduleId = typeof row.module_id === 'string' ? row.module_id : ''
  // 资金面这条线：模块是 capital / etf-flows，或触发键是 signal.capital.*（规则与到货都走它）。
  const isCapital = moduleId === 'capital' || moduleId === 'etf-flows' || triggerKey.startsWith(CAPITAL_SIGNAL_TRIGGER_PREFIX)
  if (!isCapital) return undefined
  const snapshotId = typeof row.snapshot_id === 'string' ? row.snapshot_id : ''
  if (snapshotId.length === 0) return undefined
  const snapshot = database.prepare('select facts_json from mi_analysis_snapshots where id = ? limit 1').get(snapshotId) as Record<string, unknown> | undefined
  if (snapshot === undefined || typeof snapshot.facts_json !== 'string') return undefined
  const facts = parseFacts(snapshot.facts_json)
  if (facts === undefined) return undefined
  return capitalWorkLogContent({ facts, triggerKey })
}

/** 快照事实 → 内容函数要的两格。解不出来返回 `undefined`（不拿半份数据编摘要）。 */
export function parseFacts(raw: string): readonly CapitalWorkLogFact[] | undefined {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return undefined
    return parsed.flatMap((entry): CapitalWorkLogFact[] => {
      if (entry === null || typeof entry !== 'object') return []
      const fact = entry as Record<string, unknown>
      if (typeof fact.metric !== 'string') return []
      return [{ metric: fact.metric, value: typeof fact.value === 'number' && Number.isFinite(fact.value) ? fact.value : null }]
    })
  } catch {
    return undefined
  }
}
