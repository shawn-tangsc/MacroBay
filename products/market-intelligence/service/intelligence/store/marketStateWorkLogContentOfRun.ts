import type { DatabaseSync } from 'node:sqlite'

import { marketStateRuleNames } from '../signals/marketStateRuleNames'

/**
 * 子鼠那一行的**运行级**入口（Chief 2026-12-11）：给写点层一行调用就能拿到本跑的对象与摘要。
 *
 * 只认 `module_id = 'market-state'` 的运行：别人的运行返回 `undefined`，本线不在别人的记录上编内容。
 *
 * 只有**本跑已经落了摘要**才返回内容：`running` 那一行还没有摘要，返回 `undefined` 是诚实的——
 * 那时连读数都还没冻，不写「这次没读到」这种假缺口。读库失败同样返回 `undefined`、不抛：
 * 记录是事后事实，不许把写日志变成分析的前置。
 *
 * 两条内容边界：
 * 1. **对象**只来自触发键映射（`signal.market-state.<ruleId>` → 本线那 12 条读者名），
 *    推不出就不写 `object` 键，由写点层按三态记 completeness——这里不编「对象未提供」进库。
 * 2. **摘要**优先取本跑的四段人话（`previous` 发生了什么、`judgement` 一句判断），
 *    没有四段才退到结构化结论（`change` / `summary`）；最多两行，取不到就不写 `summary` 键。
 */
export type MarketStateRunWorkLogContent = Readonly<{
  titleParams: Readonly<Record<string, string>>
  payload: Readonly<Record<string, unknown>>
}>

const MODULE_ID = 'market-state'
const TRIGGER_PREFIX = 'signal.market-state.'
/** 殿上那格只放两行：第一行读到什么，第二行判断。再多就成了一段正文。 */
const SUMMARY_MAX_LINES = 2

export function marketStateWorkLogContentOfRun(
  database: DatabaseSync,
  runId: string
): MarketStateRunWorkLogContent | undefined {
  try {
    const run = database
      .prepare('select module_id, trigger_key from mi_analysis_runs where id = ?')
      .get(runId) as Readonly<{ module_id?: string | null; trigger_key?: string | null }> | undefined
    if (run === undefined || run.module_id !== MODULE_ID) return undefined

    const summaryRow = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by version desc, created_at desc limit 1')
      .get(runId) as Readonly<{ payload_json?: string | null }> | undefined
    // running 那行还没有摘要：返回 undefined，由写点层记「不适用」，不在这里编一句话。
    if (summaryRow === undefined) return undefined

    const payload = parseSummary(summaryRow.payload_json)
    if (payload === undefined) return undefined

    const narrative = recordOf(payload.sessionNarrative)
    const conclusion = recordOf(payload.conclusion)
    const object = objectOf(run.trigger_key, narrative)
    const summary = summaryOf(narrative, conclusion)
    if (object === undefined && summary === undefined) return undefined

    return Object.freeze({
      titleParams: object === undefined ? Object.freeze({}) : Object.freeze({ object }),
      payload: summary === undefined ? Object.freeze({}) : Object.freeze({ summary })
    })
  } catch {
    return undefined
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

/** 第一行读到什么、第二行判断一句；没有四段才退到结构化结论。 */
function summaryOf(
  narrative: Readonly<Record<string, unknown>> | undefined,
  conclusion: Readonly<Record<string, unknown>> | undefined
): string | undefined {
  const lines: string[] = []
  const previous = textOf(narrative?.previous)
  const judgement = textOf(narrative?.judgement)
  if (previous !== undefined) lines.push(previous)
  if (judgement !== undefined) lines.push(judgement)
  if (lines.length === 0) {
    const change = textOf(conclusion?.change)
    const verdict = textOf(conclusion?.summary)
    if (change !== undefined) lines.push(`变化：${change}`)
    if (verdict !== undefined) lines.push(verdict)
  }
  const unique = [...new Set(lines)]
  return unique.length === 0 ? undefined : unique.slice(0, SUMMARY_MAX_LINES).join('；')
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
