import type { DatabaseSync } from 'node:sqlite'

import type { WorkLogRunContentProvider } from '@platform/agent-hall/contracts/workLogRunContent'

import { isMacroResearchAnalysisTrigger } from '../contracts/analysisTrigger'
import { MARKET_ANALYSIS_POLICY_PATH_METRICS } from '../contracts/analysisPolicyPathMetrics'
import { MACRO_RATES_FACT_METRICS } from '../contracts/macroRatesFactMetrics'

/**
 * 殿上「辰龙 · 宏观发布」那一行的**对象**与**摘要**（Chief 2026-12-11）。
 *
 * 库里原来是 `title_params_json = {}` / `payload_json = {}`：殿上那一格只剩一个状态点，
 * 读者读不出「这次辰龙看的是什么、看出什么」。这里补的是**这一行自己的内容**：
 *
 * - `title_params_json.object`：一个指标 + 这次读数（如「美债 10Y · 4.32%」）；
 * - `payload_json.summary`：≤2 行——第一行读数（含当日变动），第二行这行结论（政策含义与资产影响
 *   都在结论里）。
 *
 * 三条边界：
 * 1. **一条记录一个指标**：只挑这次运行最主要的那一个，不把几档读数拼成一串；
 * 2. **只用这次运行自己快照里的读数**：读数缺席就整块留空、只写 `payload.completeness = 'no-reading'`，
 *    不造数、不拿别的快照凑，也**不写具名占位串**（架构师 2026-12-11 定：只留空的作者里看不出区别，
 *    正是 completeness 的用处）；
 * 3. **不给读者讲内部话**：不出现触发字段名（`change10yBp` 那类账本字段）、不出现「规则未记录」
 *    这类原因码——对象与摘要都是读者语言。
 *
 * 读数与结论都来自**这条运行自己的**快照与摘要，所以内容与它跑出来的正文对得上；非辰龙的触发键
 * 返回 `undefined`，这只不在别人的记录上编内容。
 */
export type DragonWorkLogFact = Readonly<{
  metric: string
  value: string | number | null
  unit?: string | null
}>

export type DragonWorkLogConclusion = Readonly<{
  /** 结论那一句（机制 → 资产影响）。 */
  summary?: string
  /** 宏观侧那一句；没有 `summary` 时用它兜底（它也是结论的一部分，不是转载）。 */
  macro?: string | null
}>

export type DragonWorkLogContent = Readonly<{
  /** 有读数才有对象；读不到就整块留空（不写占位串）。 */
  titleParams: Readonly<{ object?: string }>
  /**
   * 摘要：读数（＋当日变动）一行、这行自己的结论一行，最多两行。
   * 读数读不到时两样都不写，只写 `completeness = 'no-reading'`——按架构师 2026-12-11 的口径：
   * **库里不许出现任何具名占位**，只留空的作者里看不出区别，正是 completeness 的用处。
   */
  payload: Readonly<{ summary?: string; completeness?: 'no-reading' }>
}>

/** 读不到读数时唯一的写法：对象与摘要都不写，用 completeness 说明原因。 */
const NO_READING: DragonWorkLogContent = Object.freeze({
  titleParams: Object.freeze({}),
  payload: Object.freeze({ completeness: 'no-reading' as const })
})

/**
 * 美债这四档读数的读者名，顺序就是选择的优先级：先 10 年期（这条线的主指标），
 * 再 2 年期、实际利率、盈亏平衡通胀，最后是 10Y−2Y 利差。指标键从契约里取，不在这里另抄一份。
 */
const rateArms = Object.freeze([
  { metric: MACRO_RATES_FACT_METRICS.us10y, name: '美债 10Y', unit: 'percent' as const },
  { metric: MACRO_RATES_FACT_METRICS.us2y, name: '美债 2Y', unit: 'percent' as const },
  { metric: MACRO_RATES_FACT_METRICS.realRate, name: '美债 10Y 实际利率', unit: 'percent' as const },
  { metric: MACRO_RATES_FACT_METRICS.breakevenInflation, name: '美债 10Y 盈亏平衡通胀', unit: 'percent' as const },
  { metric: MACRO_RATES_FACT_METRICS.termSpread10y2y, name: '10Y−2Y 利差', unit: 'bp' as const }
])

/** 这个触发键是不是辰龙的（与写点挑 actor 用同一份映射，不另写一套规则）。 */
function isDragonRun(triggerKey: string, moduleId: string | null | undefined): boolean {
  return isMacroResearchAnalysisTrigger(triggerKey, moduleId)
}

function numberOf(facts: readonly DragonWorkLogFact[], metric: string): number | undefined {
  const fact = facts.find((entry) => entry.metric === metric)
  if (fact === undefined) return undefined
  if (typeof fact.value === 'number' && Number.isFinite(fact.value)) return fact.value
  if (typeof fact.value === 'string' && fact.value.trim() !== '') {
    const parsed = Number(fact.value)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

/** 百分数一句话：最多两位小数，整数不带 `.00`。 */
function percentText(value: number): string {
  const rounded = Math.round(value * 100) / 100
  return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)}%`
}

/** bp / pp 一句话：保留符号（读者要看方向），负号统一 U+2212。 */
function signedText(value: number, unit: 'bp' | 'pp'): string {
  const rounded = Math.round(value * 10) / 10
  const sign = rounded < 0 ? '−' : '+'
  const size = Number.isInteger(Math.abs(rounded)) ? String(Math.abs(rounded)) : Math.abs(rounded).toFixed(1)
  return `${sign}${size}${unit}`
}

/** 这行自己的结论一句；没有就返回 undefined——缺结论不写占位串。 */
function conclusionLine(conclusion: DragonWorkLogConclusion): string | undefined {
  const summary = typeof conclusion.summary === 'string' ? conclusion.summary.trim() : ''
  if (summary !== '') return summary.replace(/\s*\n+\s*/gu, ' ')
  const macro = typeof conclusion.macro === 'string' ? conclusion.macro.trim() : ''
  if (macro !== '') return macro.replace(/\s*\n+\s*/gu, ' ')
  return undefined
}

/**
 * 摘要最多两行：第一行**变动**（读数本身已经在标题对象里，不在摘要里重写一遍——同一事实一行只出现
 * 一次），第二行这行自己的结论（政策含义与资产影响都在结论里）。
 */
function compose(object: string, changeLine: string, conclusion: DragonWorkLogConclusion): DragonWorkLogContent {
  const line = conclusionLine(conclusion)
  return Object.freeze({
    titleParams: Object.freeze({ object }),
    payload: Object.freeze({ summary: line === undefined ? changeLine : `${changeLine}\n${line}` })
  })
}

/** 曲线这一路：对象取主指标 + 读数；摘要第一行只给当日变动。 */
function ratesContent(facts: readonly DragonWorkLogFact[], conclusion: DragonWorkLogConclusion): DragonWorkLogContent {
  const arm = rateArms.find((candidate) => numberOf(facts, candidate.metric) !== undefined)
  if (arm === undefined) return NO_READING
  const value = numberOf(facts, arm.metric) as number
  const level = arm.unit === 'percent' ? percentText(value) : `${Math.round(value)}bp`
  const change = numberOf(facts, `${arm.metric}-change-1d`)
  // 变动缺席时退到读数本身（标题里已有对象名，这里只补一个数，不重写对象全称）。
  const changeLine = change !== undefined && arm.unit === 'percent' ? `单日 ${signedText(change, 'bp')}` : level
  return compose(`${arm.name} · ${level}`, changeLine, conclusion)
}

/** 利率路径这一路：对象是下次会议的定价概率，摘要第一行只给 24 小时的变动。 */
function policyPathContent(facts: readonly DragonWorkLogFact[], conclusion: DragonWorkLogConclusion): DragonWorkLogContent {
  const probability = numberOf(facts, MARKET_ANALYSIS_POLICY_PATH_METRICS.impliedProbability)
  if (probability === undefined) return NO_READING
  const level = percentText(probability)
  const change = numberOf(facts, MARKET_ANALYSIS_POLICY_PATH_METRICS.probabilityChange24h)
  const changeLine = change === undefined ? level : `较 24 小时前 ${signedText(change, 'pp')}`
  return compose(`利率路径 · ${level}`, changeLine, conclusion)
}

/**
 * 辰龙一次运行在殿上的内容。不是辰龙的触发键返回 `undefined`（调用方按别的线走）。
 *
 * 摘要最多两行：第一行读数，第二行结论；读数读不到就整块留空、只写 `completeness = 'no-reading'`，
 * 不写任何具名占位串（架构师 2026-12-11 定）。
 */
export function dragonWorkLogContentOf(input: Readonly<{
  triggerKey: string
  moduleId?: string | null
  facts: readonly DragonWorkLogFact[]
  conclusion: DragonWorkLogConclusion
}>): DragonWorkLogContent | undefined {
  if (!isDragonRun(input.triggerKey, input.moduleId)) return undefined
  return input.triggerKey.endsWith('.policy-path-repricing')
    ? policyPathContent(input.facts, input.conclusion)
    : ratesContent(input.facts, input.conclusion)
}

/** 摘要行只认 JSON，不认字符串字段类型；解不出就当「没有结论」，不编。 */
function conclusionOf(payloadJson: unknown): DragonWorkLogConclusion {
  if (typeof payloadJson !== 'string') return {}
  try {
    const payload = JSON.parse(payloadJson) as Record<string, unknown>
    const conclusion = payload.conclusion
    const summary = conclusion !== null && typeof conclusion === 'object'
      ? (conclusion as Record<string, unknown>).summary
      : undefined
    const macro = conclusion !== null && typeof conclusion === 'object'
      ? (conclusion as Record<string, unknown>).macro
      : undefined
    const narrative = payload.sessionNarrative
    const expectation = narrative !== null && typeof narrative === 'object'
      ? (narrative as Record<string, unknown>).expectation
      : undefined
    return {
      ...(typeof summary === 'string' ? { summary } : {}),
      // 四段式的「接下来」也是这行自己的结论面：只在没有 `conclusion` 主句时兜底。
      ...(typeof macro === 'string' ? { macro } : typeof expectation === 'string' ? { macro: expectation } : {})
    }
  } catch {
    return {}
  }
}

function factsOf(factsJson: unknown): readonly DragonWorkLogFact[] {
  if (typeof factsJson !== 'string') return []
  try {
    const parsed = JSON.parse(factsJson)
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((entry) => {
      if (entry === null || typeof entry !== 'object') return []
      const fact = entry as Record<string, unknown>
      if (typeof fact.metric !== 'string') return []
      const value = typeof fact.value === 'number' || typeof fact.value === 'string' ? fact.value : null
      return [{ metric: fact.metric, value, ...(typeof fact.unit === 'string' ? { unit: fact.unit } : {}) }]
    })
  } catch {
    return []
  }
}

/**
 * 写点侧唯一的一行调用口（W3 `runEvent`，成功那一行）：从**这条运行自己的**运行行、快照与摘要
 * 读回内容。非辰龙返回 `undefined`，调用方按通用推导走；读失败只留具名日志、不抛——日志是记录，
 * 不是业务的前置。
 */
/**
 * 平台 `WorkLogRunContentProvider` 规范入参（W2）：写点只把它放进 provider 列表，能力不感知产品。
 * 与旧 `dragonWorkLogContentOfRun` 同一份内容；旧函数保留为兼容路径，待装配切换后随批删。
 */
export const dragonWorkLogRunContentProvider: WorkLogRunContentProvider = (input) =>
  dragonWorkLogContentOfRun(input.database, input.runId)

export function dragonWorkLogContentOfRun(database: DatabaseSync, runId: string): DragonWorkLogContent | undefined {
  try {
    const run = database.prepare('select trigger_key, module_id, snapshot_id from mi_analysis_runs where id=?')
      .get(runId) as Record<string, unknown> | undefined
    if (run === undefined) return undefined
    const triggerKey = String(run.trigger_key)
    const moduleId = run.module_id === null || run.module_id === undefined ? null : String(run.module_id)
    if (!isDragonRun(triggerKey, moduleId)) return undefined
    const snapshot = database.prepare('select facts_json from mi_analysis_snapshots where id=?')
      .get(String(run.snapshot_id)) as Record<string, unknown> | undefined
    const summary = database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id=? order by version desc limit 1')
      .get(runId) as Record<string, unknown> | undefined
    return dragonWorkLogContentOf({
      triggerKey,
      moduleId,
      facts: factsOf(snapshot?.facts_json),
      conclusion: conclusionOf(summary?.payload_json)
    })
  } catch (error) {
    console.warn('MI_WORK_LOG_DRAGON_CONTENT_FAILED', { runId, message: error instanceof Error ? error.message : String(error) })
    return undefined
  }
}
