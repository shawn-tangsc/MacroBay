import type { DatabaseSync } from 'node:sqlite'
import type { WorkLogRunContentProvider } from '@platform/agent-hall/contracts/workLogRunContent'

import { fearGreedWorkLogContent, type FearGreedWorkLogFact } from './fearGreedWorkLogContent'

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

type WorkLogSummaryPayload = Readonly<{
  facts?: unknown
  sessionNarrative?: unknown
}>

/** 结论段的首句：到第一个句号（英文到第一个「. 」），再长只截断显示，不改写。 */
function firstSentence(text: string): string | undefined {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const zh = trimmed.indexOf('。')
  const en = trimmed.indexOf('. ')
  const cut = [zh === -1 ? -1 : zh + 1, en === -1 ? -1 : en + 1].filter((index) => index > 0)
  const sentence = cut.length === 0 ? trimmed : trimmed.slice(0, Math.min(...cut))
  return sentence.length > 120 ? `${sentence.slice(0, 120)}…` : sentence
}

/** 快照事实 / 摘要载荷里的 facts → 内容函数要的两格（不造数，只过手 metric/value）。 */
export function fearGreedWorkLogFactsOf(entries: unknown): readonly FearGreedWorkLogFact[] {
  return (Array.isArray(entries) ? entries : []).flatMap((entry) => {
    if (entry === null || typeof entry !== 'object') return []
    const fact = entry as Record<string, unknown>
    if (typeof fact.metric !== 'string') return []
    return [{ metric: fact.metric, value: typeof fact.value === 'number' || typeof fact.value === 'string' ? fact.value : null }]
  })
}

/**
 * 摘要/输出载荷 → 殿上对象与摘要的纯投影（运行级读口与 `base.buildWorkRecord` 共用这一份）。
 *
 * 「一句判断」只从本次结论里原样取首句（产品与架构师 2026-12-11 定）：取不到就不写，不拿规则拼。
 */
export function fearGreedWorkLogContentOfSummary(summary: WorkLogSummaryPayload): FearGreedRunWorkLogContent {
  const facts = fearGreedWorkLogFactsOf(summary.facts)
  const expectation = summary.sessionNarrative !== null && typeof summary.sessionNarrative === 'object'
    ? (summary.sessionNarrative as Readonly<{ expectation?: unknown }>).expectation
    : undefined
  const judgement = typeof expectation === 'string' ? firstSentence(expectation) : undefined
  return fearGreedWorkLogContent(facts, judgement)
}

export function fearGreedWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string
): FearGreedRunWorkLogContent | undefined {
  try {
    const run = database.prepare('select module_id from mi_analysis_runs where id = ?').get(runId) as { module_id?: string | null } | undefined
    if (run?.module_id !== 'fear-greed') return undefined
    const row = database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by version desc limit 1').get(runId) as { payload_json?: string | null } | undefined
    if (row?.payload_json === undefined || row.payload_json === null) return undefined
    return fearGreedWorkLogContentOfSummary(JSON.parse(String(row.payload_json)) as WorkLogSummaryPayload)
  } catch {
    return undefined
  }
}

/**
 * 平台 `WorkLogRunContentProvider` 规范入参（§4.1.15 W2）：写点只把它放进 provider 列表，
 * 能力不感知产品。只认寅虎模块已落摘要的运行；其余交给写点层通用推导。
 */
export const fearGreedWorkLogRunContentProvider: WorkLogRunContentProvider = (input) =>
  fearGreedWorkLogContentOfRun(input.database, input.runId)
