import type { DatabaseSync } from 'node:sqlite'

import { marketStateLegOf } from './marketStateRuleWorkLogContent'
import {
  MARKET_STATE_STEP_IDS,
  marketStateStepIdOf,
  type MarketStateStepTrace
} from './marketStateStepNames'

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
 * 读数（2026-12-15 原型 v2）：从**这次运行自己的冻结快照**取每条腿的 24 小时读数——
 * 哪条腿有数、哪个时刻、哪条没有，都是那次运行的事实；缺的腿单独列出来（`missing`），
 * 抽屉写「这次没读到」，不写 0、不拿别的窗口凑。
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

/** 抽屉里那五条腿：加密两条、纳指代理、美元、黄金。 */
export type MarketStateLeg = 'btc' | 'eth' | 'index' | 'dollar' | 'gold'

export type MarketStateReading = Readonly<{
  leg: MarketStateLeg
  /** 百分数（`percent` 值原样，渲染层只做显示取整）；黄金给价位时是 USD/oz。 */
  value: number
  unit: 'percent' | 'usd-per-oz'
  /** 这条读数自己的时刻（不是运行时刻）：读者要能看出它截至哪一根。 */
  atMs: string
}>

export type MarketStateDetail = Readonly<{
  direction?: string
  strength?: number
  conditions?: readonly string[]
  trigger?: MarketStateTrigger
  /** 腿名（BTC / ETH / 纳指…）：由规则键推，推不出就不给。 */
  leg?: string
  /** 这次运行读到的 24 小时读数，按腿固定顺序（BTC/ETH/纳指/美元/黄金）。 */
  readings?: readonly MarketStateReading[]
  /** 这次运行没读到 24 小时读数的腿：抽屉据此写「这次没读到」，与「读到了但旧」分开。 */
  missing?: readonly MarketStateLeg[]
  /**
   * 八步的逐问结论（2026-12-15）：按步骤 id 取值，**不按调用序号**——`call_index` 是调用序，
   * 一次重试就把后面整体挪位。八步缺任何一步就整块不给：宁可不画，也不画一行「这一步没记录」。
   */
  steps?: readonly MarketStateStepTrace[]
  /** 显式判读状态（记录层落，不靠方向猜）：有判断 / 判不出；判不出可带原因码。 */
  judged?: Readonly<{ state: 'judged' | 'undecided'; reasonCode?: string }>
}>

const LEG_ORDER: readonly MarketStateLeg[] = Object.freeze(['btc', 'eth', 'index', 'dollar', 'gold'])

/** 每条腿的 24 小时读数取哪一条事实：指标名 + 标的（快照里就这两个键）。 */
const READING_METRIC: Readonly<Record<MarketStateLeg, Readonly<{ metric: string; subjects: readonly string[] }>>> = Object.freeze({
  btc: { metric: 'price-return-24h', subjects: ['BTC'] },
  eth: { metric: 'price-return-24h', subjects: ['ETH'] },
  // 纳指这条腿的标的是回答那一行的仪器：真指数叫 USTEC，代币化代理叫 QQQUSDT。
  index: { metric: 'price-return-24h', subjects: ['USTEC', 'QQQUSDT'] },
  dollar: { metric: 'dollar-index-return-24h', subjects: ['usd-index'] },
  gold: { metric: 'gold-return-24h', subjects: ['gold'] }
})

export function marketStateDetailOf(database: DatabaseSync, runId: string): MarketStateDetail | undefined {
  if (runId === '') return undefined
  const run = database.prepare('select trigger_key from mi_analysis_runs where id = ? limit 1').get(runId) as Record<string, unknown> | undefined
  if (run === undefined) return undefined
  const triggerKey = typeof run.trigger_key === 'string' ? run.trigger_key : ''
  const summary = database.prepare('select payload_json from mi_analysis_summaries where analysis_run_id = ? order by created_at desc limit 1').get(runId) as Record<string, unknown> | undefined
  const conclusion = conclusionOf(summary)
  const trigger = triggerKey.startsWith('signal.market-state.') ? triggerOf(database, runId) : undefined
  const leg = marketStateLegOf(triggerKey)
  const readings = readingsOf(database, runId)
  const trace = traceOf(summary)
  const judged = judgedOf(summary)
  const detail: MarketStateDetail = Object.freeze({
    ...(typeof conclusion?.direction === 'string' ? { direction: conclusion.direction } : {}),
    ...(typeof conclusion?.evidenceStrength === 'number' ? { strength: conclusion.evidenceStrength } : {}),
    ...(Array.isArray(conclusion?.conditions) && conclusion.conditions.length > 0
      ? { conditions: Object.freeze(conclusion.conditions.filter((item): item is string => typeof item === 'string' && item.trim() !== '')) }
      : {}),
    ...(trigger === undefined ? {} : { trigger }),
    ...(leg === undefined ? {} : { leg }),
    ...(readings === undefined ? {} : readings),
    ...(trace === undefined ? {} : { steps: trace }),
    ...(judged === undefined ? {} : { judged })
  })
  return Object.keys(detail).length === 0 ? undefined : detail
}

/**
 * 这次运行的读数与缺口，从它自己的冻结快照取。
 *
 * 快照读不到就**两层都给不出**（调用方据此不画那一块）：宁可整块不出现，也不拿当前行情补一份
 * 「看起来像这次」的读数。
 */
function readingsOf(database: DatabaseSync, runId: string): Readonly<Pick<MarketStateDetail, 'readings' | 'missing'>> | undefined {
  const run = database.prepare('select snapshot_id from mi_analysis_runs where id = ? limit 1').get(runId) as Record<string, unknown> | undefined
  const snapshotId = run?.snapshot_id
  if (typeof snapshotId !== 'string' || snapshotId === '') return undefined
  const row = database.prepare('select facts_json from mi_analysis_snapshots where id = ? limit 1').get(snapshotId) as Record<string, unknown> | undefined
  if (row === undefined || typeof row.facts_json !== 'string') return undefined
  let facts: readonly unknown[]
  try {
    const parsed: unknown = JSON.parse(row.facts_json)
    if (!Array.isArray(parsed)) return undefined
    facts = parsed
  } catch {
    return undefined
  }
  const readings: MarketStateReading[] = []
  const missing: MarketStateLeg[] = []
  for (const leg of LEG_ORDER) {
    const wanted = READING_METRIC[leg]
    const hit = facts.find((entry): entry is Record<string, unknown> => {
      if (entry === null || typeof entry !== 'object') return false
      const fact = entry as Record<string, unknown>
      if (fact.metric !== wanted.metric) return false
      const subject = fact.subject
      if (typeof subject !== 'string' || !wanted.subjects.includes(subject)) return false
      return typeof fact.value === 'number' && Number.isFinite(fact.value) &&
        typeof fact.observedAt === 'string' && fact.observedAt !== ''
    })
    if (hit === undefined) { missing.push(leg); continue }
    readings.push(Object.freeze({
      leg, value: hit.value as number, unit: 'percent', atMs: String(hit.observedAt)
    }))
  }
  if (readings.length === 0 && missing.length === 0) return undefined
  return Object.freeze({
    ...(readings.length === 0 ? {} : { readings: Object.freeze(readings) }),
    ...(missing.length === 0 ? {} : { missing: Object.freeze(missing) })
  })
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

/** 结论 payload 本体（`sessionTrace` / `judged` 是与 `conclusion` 同层的新字段）。 */
function payloadOf(summary: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  if (summary === undefined || typeof summary.payload_json !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(summary.payload_json)
    return parsed !== null && typeof parsed === 'object' ? parsed as Record<string, unknown> : undefined
  } catch {
    return undefined
  }
}

/**
 * 八步逐问答案：按**步骤 id** 收，按八步固定顺序给。
 *
 * 任何一步缺失就返回 `undefined`（整块不画）：八步是一条链，缺一步的「它是怎么想到的」会读成
 * 另一种意思，不如不画。同一步出现两次取最后一条（重试后的那条才是结论）。
 */
function traceOf(summary: Record<string, unknown> | undefined): readonly MarketStateStepTrace[] | undefined {
  return marketStateTraceOf(payloadOf(summary))
}

/** 纯函数版本（记录 payload → 八步）；投影与用例都走这一处。 */
export function marketStateTraceOf(payload: Record<string, unknown> | undefined): readonly MarketStateStepTrace[] | undefined {
  const raw = payload?.sessionTrace
  if (!Array.isArray(raw)) return undefined
  const byStep = new Map<string, string>()
  for (const entry of raw) {
    if (entry === null || typeof entry !== 'object') continue
    const record = entry as Record<string, unknown>
    const questionId = typeof record.questionId === 'string' ? record.questionId : undefined
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    if (questionId === undefined || text === '') continue
    const stepId = marketStateStepIdOf(questionId)
    if (stepId === undefined) continue
    byStep.set(stepId, text)
  }
  const ordered: MarketStateStepTrace[] = []
  for (const stepId of MARKET_STATE_STEP_IDS) {
    const text = byStep.get(stepId)
    if (text === undefined) return undefined
    ordered.push(Object.freeze({ questionId: stepId, text }))
  }
  return Object.freeze(ordered)
}

/** 显式判读状态：只认闭集里的两档；缺字段或形状不对就不给（不拿方向去猜）。 */
function judgedOf(summary: Record<string, unknown> | undefined): MarketStateDetail['judged'] | undefined {
  return marketStateJudgedOf(payloadOf(summary))
}

/** 纯函数版本（记录 payload → 显式判读状态）；缺字段就是没有，**不拿 direction 推断**。 */
export function marketStateJudgedOf(payload: Record<string, unknown> | undefined): MarketStateDetail['judged'] | undefined {
  const raw = payload?.judged
  if (raw === null || typeof raw !== 'object') return undefined
  const record = raw as Record<string, unknown>
  const state = record.state
  if (state !== 'judged' && state !== 'undecided') return undefined
  const reasonCode = typeof record.reasonCode === 'string' && record.reasonCode.trim() !== '' ? record.reasonCode.trim() : undefined
  return Object.freeze({ state, ...(reasonCode === undefined ? {} : { reasonCode }) })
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
