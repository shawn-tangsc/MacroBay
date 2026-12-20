import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogRunContentProvider } from '@platform/agent-hall/contracts/workLogRunContent'

import { marketStateRuleNames } from '../signals/marketStateRuleNames'

/**
 * 子鼠那一行的**运行级**入口（Chief 2026-12-11）：给写点层一行调用就能拿到本跑的对象与摘要。
 *
 * 只认 `module_id = 'market-state'` 的运行，并且**把三种“没有内容”分开说**（架构师 2026-12-11）：
 * 写点层拿到 `undefined` 只能猜，所以这里显式给 `kind`，由函数自己说清是哪一种，写点不再反推。
 *
 * ```
 * { kind: 'content', titleParams, payload }  // 有内容；object 可能缺（推不出对象），summary 一定有
 * { kind: 'not-applicable' }                 // 不是本线 / running 还没落摘要：不记缺口
 * { kind: 'unreadable', reason }             // 读库或解析失败：不写 object，completeness 记「读不到」
 * ```
 *
 * 内容边界两条：
 * 1. **对象**只来自触发键映射（`signal.market-state.<ruleId>` → 本线那 12 条读者名），
 *    推不出就不写 `object` 键——这里不编「对象未提供」进库。
 * 2. **摘要**优先取本跑的四段人话（`previous` 发生了什么、`judgement` 一句判断），
 *    没有四段才退到结构化结论（`change` / `summary`）；每段取首句、每行限长，最多两行。
 *    不拿状态码或事件名拼句子。
 */
export type MarketStateRunWorkLogContent =
  | Readonly<{ kind: 'content'; titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }>
  | Readonly<{ kind: 'not-applicable' }>
  | Readonly<{ kind: 'unreadable'; reason: MarketStateRunWorkLogUnreadableReason }>

export type MarketStateRunWorkLogUnreadableReason = 'read-failed' | 'summary-unparsable'

/** 运行行内容的规范入参（审计/桥接共用）：只读这次运行自己的身份与摘要载荷，不写库。 */
export type MarketStateRunWorkLogContentInput = Readonly<{
  moduleId: string | null | undefined
  triggerKey: string | null | undefined
  payload: Readonly<Record<string, unknown>>
}>

/**
 * 纯投影：这次运行的触发键与摘要载荷 → 殿上对象与两行摘要（`OfRun` 与 `buildWorkRecord` 同源）。
 * 不是本线、或摘要与结构化结论都读不出时返回 `undefined`（没有内容，不编）。
 */
export function marketStateRunWorkLogContentOf(
  input: MarketStateRunWorkLogContentInput
): Readonly<{ titleParams: Readonly<Record<string, string>>; payload: Readonly<Record<string, unknown>> }> | undefined {
  if (input.moduleId !== MODULE_ID) return undefined
  const narrative = recordOf(input.payload.sessionNarrative)
  const conclusion = recordOf(input.payload.conclusion)
  const object = objectOf(input.triggerKey, narrative)
  const summary = summaryOf(narrative, conclusion)
  if (summary === undefined) return undefined
  return Object.freeze({
    titleParams: object === undefined ? Object.freeze({}) : Object.freeze({ object }),
    payload: Object.freeze({ summary })
  })
}

const MODULE_ID = 'market-state'
const TRIGGER_PREFIX = 'signal.market-state.'
/** 殿上那格只放两行：第一行读到什么，第二行判断。再多就成了一段正文。 */
const SUMMARY_MAX_LINES = 2
/** 每行上限：一句读完，不把一段正文塞进一格（真库的 previous 是多段全文）。 */
const SUMMARY_LINE_MAX_CHARS = 60

export function marketStateWorkLogContentOfRun(database: DatabaseSync, runId: string): MarketStateRunWorkLogContent {
  let run: Readonly<{ module_id?: string | null; trigger_key?: string | null }> | undefined
  let summaryRow: Readonly<{ payload_json?: string | null }> | undefined
  try {
    run = database
      .prepare('select module_id, trigger_key from mi_analysis_runs where id = ?')
      .get(runId) as Readonly<{ module_id?: string | null; trigger_key?: string | null }> | undefined
    if (run === undefined || run.module_id !== MODULE_ID) return Object.freeze({ kind: 'not-applicable' })
    summaryRow = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by version desc, created_at desc limit 1')
      .get(runId) as Readonly<{ payload_json?: string | null }> | undefined
  } catch {
    // 读库失败不是「没有内容」：写点要能记成「读不到」，而不是悄悄记成不适用。
    return Object.freeze({ kind: 'unreadable', reason: 'read-failed' })
  }
  // running 那行还没有摘要：不适用，不在这里编一句话。
  if (summaryRow === undefined) return Object.freeze({ kind: 'not-applicable' })

  const payload = parseSummary(summaryRow.payload_json)
  if (payload === undefined) return Object.freeze({ kind: 'unreadable', reason: 'summary-unparsable' })

  const content = marketStateRunWorkLogContentOf({
    moduleId: run.module_id,
    triggerKey: run.trigger_key,
    payload
  })
  // 摘要是这一行的必需品：两段人话与结构化结论都读不出时，没有「内容」可言，按不适用记（没有就是没有）。
  if (content === undefined) return Object.freeze({ kind: 'not-applicable' })
  return Object.freeze({ kind: 'content', ...content })
}

/**
 * 平台 `WorkLogRunContentProvider` 规范入参（B3-3 / W2）：写点只把它放进 provider 列表，
 * 能力不感知产品。`not-applicable` / `unreadable` 都映射为 `undefined`（由写点走通用推导）。
 */
export const marketStateWorkLogRunContentProvider: WorkLogRunContentProvider = (input) => {
  const content = marketStateWorkLogContentOfRun(input.database, input.runId)
  if (content.kind !== 'content') return undefined
  return {
    ...(Object.keys(content.titleParams).length === 0 ? {} : { titleParams: content.titleParams }),
    ...(Object.keys(content.payload).length === 0 ? {} : { payload: content.payload })
  }
}

/** 触发键 → 本线那 12 条读者名；不是本线的键或查不到名字就 `undefined`。 */
function objectOf(triggerKey: string | null | undefined, narrative: Readonly<Record<string, unknown>> | undefined): string | undefined {
  const fromRun = nameOfTriggerKey(triggerKey)
  if (fromRun !== undefined) return fromRun
  // 有的运行把规则写在摘要的触发块里（老数据/手动重跑），那里是裸 ruleId，补前缀再查同一张表。
  const trigger = recordOf(narrative?.trigger)
  const ruleId = typeof trigger?.ruleId === 'string' ? trigger.ruleId : undefined
  return ruleId === undefined ? undefined : nameOfTriggerKey(`${TRIGGER_PREFIX}${ruleId}`)
}

function nameOfTriggerKey(triggerKey: string | null | undefined): string | undefined {
  if (typeof triggerKey !== 'string' || !triggerKey.startsWith(TRIGGER_PREFIX)) return undefined
  return marketStateRuleNames[triggerKey.slice(TRIGGER_PREFIX.length)]?.zh
}

/**
 * 第一行读到什么、第二行判断一句；没有四段才退到结构化结论。
 *
 * 真库第一版数据教了一次（2026-12-11）：`previous` 不是一句话，是**整段多段正文**（含空行），
 * 原样拼进来会得到一大段，殿上那格放不下。所以每段只取**首句**并限长，两行封顶。
 */
function summaryOf(
  narrative: Readonly<Record<string, unknown>> | undefined,
  conclusion: Readonly<Record<string, unknown>> | undefined
): string | undefined {
  const lines: string[] = []
  const previous = firstSentence(textOf(narrative?.previous))
  const judgement = firstSentence(textOf(narrative?.judgement))
  if (previous !== undefined) lines.push(previous)
  if (judgement !== undefined) lines.push(judgement)
  if (lines.length === 0) {
    const change = firstSentence(textOf(conclusion?.change))
    const verdict = firstSentence(textOf(conclusion?.summary))
    if (change !== undefined) lines.push(`变化：${change}`)
    if (verdict !== undefined) lines.push(verdict)
  }
  const unique = [...new Set(lines)]
  return unique.length === 0 ? undefined : unique.slice(0, SUMMARY_MAX_LINES).join('；')
}

/** 一段正文 → 它的首句（到句号/问号/叹号或第一个空行为止），超过上限截断并留省略号。 */
function firstSentence(text: string | undefined): string | undefined {
  if (text === undefined) return undefined
  const flat = text.replace(/\s+/g, ' ').trim()
  if (flat === '') return undefined
  const ended = flat.search(/[。！？!?]/)
  const sentence = ended >= 0 ? flat.slice(0, ended) : flat
  const trimmed = sentence.trim()
  return trimmed.length > SUMMARY_LINE_MAX_CHARS ? `${trimmed.slice(0, SUMMARY_LINE_MAX_CHARS)}…` : trimmed
}

function parseSummary(raw: string | null | undefined): Readonly<Record<string, unknown>> | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined
  try {
    const value: unknown = JSON.parse(raw)
    return recordOf(value)
  } catch {
    return undefined
  }
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : undefined
}

function textOf(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim() : ''
  return text === '' ? undefined : text
}
