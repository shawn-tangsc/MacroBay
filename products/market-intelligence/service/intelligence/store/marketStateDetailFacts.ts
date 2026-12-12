import type { DatabaseSync } from 'node:sqlite'

import { marketStateLegOf } from './marketStateRuleWorkLogContent'

/**
 * 殿详情里「子鼠 · 市场状态」这一单自己的事实（用户 2026-12-12 点头的原型）。
 *
 * 抽屉里要能读懂三件既有事实：
 * - **方向与强度**：`conclusion.direction` / `evidenceStrength`（强度只给 1–5，渲染成词，不印分数）；
 * - **触发条件**：这一行的账本证据（`mi_analysis_trigger_ledger.evidence_json`）——收盘、被破的那一端、
 *   越界幅度、门槛；**方向按 `observedPercent` 的符号定**，负取 `rangeLow` 写下沿、正取 `rangeHigh` 写上沿，
 *   不许写死某一端，也不许两端并列；
 * - **失效条件**：`conclusion.conditions`（空数组就是没有）。
 *
 * 一律**读不到就不给字段**：调用方按「没有的块不画」处理，不拿占位字补。
 * 读数（这次模型引用了哪几条证据）不在这里出：那需要模型给出的证据引用 + 指标读者名，
 * 现在两者都没有，抽屉就不画那一块——不编、不拿快照里别的数凑。
 */
export type MarketStateTrigger = Readonly<{
  /** 破位那一侧的边界价位。 */
  bound: number
  /** `low` = 跌破下沿，`high` = 升破上沿。 */
  side: 'low' | 'high'
  close: number
  /** 越界幅度（正数，百分数）。 */
  breachedPercent: number
  thresholdPercent: number
  /** 这一拍的口径（毫秒）；渲染成「15 分钟」这类人话。 */
  bucketMs: number
}>

export type MarketStateDetail = Readonly<{
  direction?: string
  strength?: number
  conditions?: readonly string[]
  trigger?: MarketStateTrigger
  /** 腿名（BTC / ETH / 纳指…）：由规则键推，推不出就不给。 */
  leg?: string
}>

export function marketStateDetailOf(database: DatabaseSync, runId: string): MarketStateDetail | undefined {
  if (runId === '') return undefined
  const run = database.prepare('select trigger_key from mi_analysis_runs where id = ? limit 1').get(runId) as Record<string, unknown> | undefined
  if (run === undefined) return undefined
  const triggerKey = typeof run.trigger_key === 'string' ? run.trigger_key : ''
  const summary = database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by created_at desc limit 1').get(runId) as Record<string, unknown> | undefined
  const conclusion = conclusionOf(summary)
  const trigger = triggerKey.startsWith('signal.market-state.') ? triggerOf(database, runId) : undefined
  const leg = marketStateLegOf(triggerKey)
  const detail: MarketStateDetail = Object.freeze({
    ...(typeof conclusion?.direction === 'string' ? { direction: conclusion.direction } : {}),
    ...(typeof conclusion?.evidenceStrength === 'number' ? { strength: conclusion.evidenceStrength } : {}),
    ...(Array.isArray(conclusion?.conditions) && conclusion.conditions.length > 0
      ? { conditions: Object.freeze(conclusion.conditions.filter((item): item is string => typeof item === 'string' && item.trim() !== '')) }
      : {}),
    ...(trigger === undefined ? {} : { trigger }),
    ...(leg === undefined ? {} : { leg })
  })
  return Object.keys(detail).length === 0 ? undefined : detail
}

function conclusionOf(summary: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (summary === undefined || typeof summary.payload_json !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(summary.payload_json)
    if (parsed === null || typeof parsed !== 'object') return undefined
    const conclusion = (parsed as Record<string, unknown>).conclusion
    return conclusion !== null && typeof conclusion === 'object' ? (conclusion as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/**
 * 触发条件只从**这一行自己的账本证据**取：`evidence_json.signals[0].values`。
 * 取不到就返回 `undefined`（抽屉不画触发行），不拿标题或摘要反推。
 */
function triggerOf(database: DatabaseSync, runId: string): MarketStateTrigger | undefined {
  const row = database.prepare('select evidence_json from mi_analysis_trigger_ledger where analysis_run_id = ? order by created_at desc limit 1').get(runId) as Record<string, unknown> | undefined
  if (row === undefined || typeof row.evidence_json !== 'string' || row.evidence_json === '') return undefined
  let values: Record<string, unknown> | undefined
  let bucketMs = 900_000
  try {
    const parsed: unknown = JSON.parse(row.evidence_json)
    if (parsed === null || typeof parsed !== 'object') return undefined
    const signals = (parsed as Record<string, unknown>).signals
    const first = Array.isArray(signals) ? signals[0] : undefined
    if (first === null || typeof first !== 'object') return undefined
    const record = first as Record<string, unknown>
    const rawValues = record.values
    if (rawValues === null || typeof rawValues !== 'object') return undefined
    values = rawValues as Record<string, unknown>
    const window = record.window
    if (window !== null && typeof window === 'object') {
      const amount = (window as Record<string, unknown>).amount
      const bucket = (window as Record<string, unknown>).bucketMs
      if (typeof amount === 'number' && typeof bucket === 'number' && amount > 0 && bucket > 0) bucketMs = amount * bucket
    }
  } catch {
    return undefined
  }
  const close = numberAt(values, 'close')
  const observed = numberAt(values, 'observedPercent')
  const threshold = numberAt(values, 'thresholdPercent')
  if (close === undefined || observed === undefined || threshold === undefined || observed === 0) return undefined
  const side: 'low' | 'high' = observed < 0 ? 'low' : 'high'
  const bound = numberAt(values, side === 'low' ? 'rangeLow' : 'rangeHigh')
  if (bound === undefined) return undefined
  return Object.freeze({ close, bound, side, breachedPercent: Math.abs(observed), thresholdPercent: threshold, bucketMs })
}

function numberAt(values: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = values?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
