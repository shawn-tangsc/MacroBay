import type { DatabaseSync } from 'node:sqlite'

/**
 * 殿详情的「分析正文」与「因为什么触发」（用户 2026-12-12，Chief 派）。
 *
 * 用户看未羊的详情问「你的分析有一大块呢？怎么没显示上去？」——那一块一直在库里
 * （`mi_analysis_summaries.payload_json.conclusion`），只是详情从来没读过它。
 * 这一层只回答两件事实：**正文有哪几段**、**这次为什么跑**。
 *
 * 三条硬规矩：
 * 1. **有哪段给哪段**：真库里 `change` 常常是空串（2026-12-12 实测的稳定币那条就是 ""），
 *    空段跳过，绝不拼一个空字符串占位。
 * 2. **触发原因给键与参数，不给句子**：一句话要分中英两版，句子归渲染层的文案表；
 *    数据层只给「哪一种触发 + 哪条规则」，绝不印内部 id（用户：看不懂的词不上屏）。
 * 3. **读不到就 `undefined`**：没这条运行、没摘要、摘要读不出来都是「读不到」，
 *    不造一段话顶上。
 */

/**
 * 触发原因：语言无关的引用，渲染层按它查中英文案。
 *
 * - `rule`：规则命中，`ruleId` 是规则自己的 id（名字查 `triggerRuleNames`，查不到用「规则未记录」）；
 * - `schedule`：到点自动跑（盘口开盘、每日宏观）；
 * - `manual`：读者点的（立即分析、按条解读、重新生成）；
 * - `unnamed`：没有对应规则名的触发（日历实际值、行情反应这类）——渲染层用中性说法。
 */
export type AnalysisBodyTriggerReason =
  | Readonly<{ kind: 'rule'; ruleId: string }>
  | Readonly<{ kind: 'schedule' }>
  | Readonly<{ kind: 'manual' }>
  | Readonly<{ kind: 'unnamed' }>

export type AnalysisBody = Readonly<{
  /** 读者顺序的正文段落：变化 → 因果链 → 条件 → 结论句。只含非空段。 */
  paragraphs: readonly string[]
  /** 这次为什么跑；推不出来也给中性那一档，不给 `undefined`（详情里总要回答「因为什么」）。 */
  triggerReason: AnalysisBodyTriggerReason
}>

/** 触发键 → 语言无关的引用。推不出规则名的一律 `unnamed`，绝不回显触发键原文。 */
export function triggerReasonOf(triggerKey: string): AnalysisBodyTriggerReason {
  const parts = triggerKey.split('.').filter(part => part !== '')
  if (parts[0] === 'signal' && parts.length >= 3) {
    return { kind: 'rule', ruleId: parts.slice(2).join('.') }
  }
  if (parts[0] === 'schedule') return { kind: 'schedule' }
  if (parts[0] === 'manual' || parts[0] === 'news') return { kind: 'manual' }
  return { kind: 'unnamed' }
}

function textOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length === 0 ? undefined : trimmed
}

/** 正文段落：只收 `conclusion` 里读者要看的那四段，按顺序、去空、去重（同一句不重复出现）。 */
export function analysisParagraphsOf(conclusion: unknown): string[] {
  if (typeof conclusion !== 'object' || conclusion === null) return []
  const fields = conclusion as { change?: unknown; causalChain?: unknown; conditions?: unknown; summary?: unknown }
  const paragraphs: string[] = []
  const push = (value: unknown): void => {
    const text = textOf(value)
    if (text === undefined || paragraphs.includes(text)) return
    paragraphs.push(text)
  }
  push(fields.change)
  push(fields.causalChain)
  if (Array.isArray(fields.conditions)) for (const condition of fields.conditions) push(condition)
  push(fields.summary)
  return paragraphs
}

/**
 * 一次运行的分析正文 + 触发原因。
 *
 * 正文取**最新版本**的摘要（修正版覆盖首版）；摘要不存在或解析失败 → `undefined`。
 * 正文一段都拼不出来时仍返回对象（`paragraphs: []`）：触发原因照样有用，渲染层按空块不画。
 */
export function analysisBodyOf(database: DatabaseSync, runId: string): AnalysisBody | undefined {
  let triggerKey: string
  try {
    const run = database.prepare('select trigger_key from mi_analysis_runs where id=?').get(runId) as { trigger_key?: unknown } | undefined
    if (run === undefined) return undefined
    triggerKey = typeof run.trigger_key === 'string' ? run.trigger_key : ''
  } catch {
    return undefined
  }
  let raw: unknown
  try {
    const row = database
      .prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as { payload_json?: unknown } | undefined
    raw = row?.payload_json
  } catch {
    return undefined
  }
  if (typeof raw !== 'string' || raw.trim() === '') return undefined
  let payload: { conclusion?: unknown }
  try {
    payload = JSON.parse(raw) as { conclusion?: unknown }
  } catch {
    return undefined
  }
  return { paragraphs: analysisParagraphsOf(payload.conclusion), triggerReason: triggerReasonOf(triggerKey) }
}
