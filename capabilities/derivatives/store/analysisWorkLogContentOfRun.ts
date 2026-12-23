import type { DatabaseSync } from 'node:sqlite'
import type {
  WorkLogRunContentInput,
  WorkLogRunContentProvider
} from '@platform/agent-hall/contracts/workLogRunContent'
import { readAnalysisSummaryByRun } from '@platform/ai/analysis-run/store/conclusionStore'

import {
  ANALYSIS_WORK_LOG_OBJECT_UNAVAILABLE,
  analysisWorkLogContent,
  type AnalysisWorkLogContent,
  type AnalysisWorkLogReading
} from './analysisWorkLogContent'
import {
  positioningJudgementFromFacts,
  type PositioningJudgement
} from '../analysis/positioningJudgement'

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

/** 各能力运行内容共用的「本次读数 → 殿上对象/摘要」纯投影；`OfRun` 与 `buildWorkRecord` 只走这一份。 */
export function analysisWorkLogRunContent(input: Readonly<{
  moduleId: string
  readings: readonly AnalysisWorkLogReading[]
  conclusion?: Readonly<{ summary?: string }>
  /** X7：规则代码生成的判断底稿；只随有读数的记录写入（no-reading 行保持空对象）。 */
  judgement?: PositioningJudgement
}>): AnalysisWorkLogRunContent {
  const content = analysisWorkLogContent(input)
  const base = withoutNamedPlaceholder(content)
  if (input.judgement === undefined || base.payload.completeness === 'no-reading') return base
  return Object.freeze({
    titleParams: base.titleParams,
    payload: Object.freeze({ ...base.payload, judgement: input.judgement })
  })
}

/** 从快照事实（JSON 已解析或内存数组）取本线要的读数；不造数、不过手别人的指标。 */
export function analysisWorkLogReadingsFromFacts(facts: unknown): readonly AnalysisWorkLogReading[] {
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

/**
 * 平台 `registerWorkLogRunContentProviders` 规范入参的内容 provider（B3-3 / W2）：
 * 产品/平台只把该函数放进 provider 列表，不在这里感知任何产品模块。
 */
export const derivativesWorkLogRunContentProvider: WorkLogRunContentProvider = (
  input: WorkLogRunContentInput
) => analysisWorkLogContentOfRun(input.database, input.runId, input.summary)

export function analysisWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string,
  summary?: Readonly<Record<string, unknown>>
): AnalysisWorkLogRunContent | undefined {
  const run = database.prepare(
    'select module_id, snapshot_id, trigger_key from mi_analysis_runs where id = ? limit 1'
  ).get(runId) as Record<string, unknown> | undefined
  if (run === undefined) return undefined
  const moduleId = typeof run.module_id === 'string' ? run.module_id : ''
  if (!OWNED_MODULES.has(moduleId)) return undefined

  const snapshotId = typeof run.snapshot_id === 'string' ? run.snapshot_id : ''
  const facts = snapshotId === '' ? [] : factsOf(database, snapshotId)
  const readings = analysisWorkLogReadingsFromFacts(facts)
  const triggerKey = typeof run.trigger_key === 'string' ? run.trigger_key : undefined
  const judgement = positioningJudgementFromFacts({
    facts,
    ...(triggerKey === undefined ? {} : { triggerKey })
  })
  const conclusion = conclusionOf(database, runId, summary)
  return analysisWorkLogRunContent({
    moduleId,
    readings,
    ...(judgement === undefined ? {} : { judgement }),
    ...(conclusion === undefined ? {} : { conclusion })
  })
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

/** 这次运行自己快照里的原始事实；判断底稿与读数都从这一份来，不另取数。 */
function factsOf(database: DatabaseSync, snapshotId: string): readonly unknown[] {
  const snapshot = database.prepare('select facts_json from mi_analysis_snapshots where id = ? limit 1').get(snapshotId) as Record<string, unknown> | undefined
  if (snapshot === undefined || typeof snapshot.facts_json !== 'string') return []
  let facts: unknown
  try {
    facts = JSON.parse(snapshot.facts_json)
  } catch {
    return []
  }
  return Array.isArray(facts) ? facts : []
}

/** 结论只用这次运行自己的那句；读不到就不拼第二行，不拿别的运行凑。 */
function conclusionOf(
  database: DatabaseSync,
  runId: string,
  summary?: Readonly<Record<string, unknown>>
): Readonly<{ summary?: string }> | undefined {
  const parsed = readAnalysisSummaryByRun(database, runId, summary)
  if (parsed === undefined) return undefined
  const conclusion = parsed.conclusion
  if (typeof conclusion !== 'object' || conclusion === null) return undefined
  const text = (conclusion as Record<string, unknown>).summary
  return typeof text === 'string' && text.trim() !== '' ? { summary: text } : undefined
}
