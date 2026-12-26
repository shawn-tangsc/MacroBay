/**
 * 事件交易 · 条件判定契约（辰龙技术契约 §2.6 / §9.1）。
 *
 * 酉鸡 InvalidationCondition 与辰龙 StopCondition 是同一个概念，共用这一份形状与判定器。
 * 条件只表达「什么情况下不算数 / 什么条件才算数」，判定是确定性的，不调模型。
 */
import type { PriceFailureReason } from '@capabilities/shared-contracts'
import type { EventTradeInstrument } from './assetConfig'

export type PriceLevelRef = 'start-price' | '24h-high' | '24h-low' | '7d-high' | '7d-low'

/**
 * 什么时候的价格算数（不是价格基）：`quote` 盘中即时价；`1h-close` 1 小时 K 线整点收盘；
 * `utc-day-close` UTC 00:00Z 日线收盘。缺省按 `quote` 解释，辰龙存量止损不改写、不回填。
 */
export type PriceConfirmation = 'quote' | '1h-close' | 'utc-day-close'

/** `capability:metric:subject`，与酉鸡 watchableReadings 同格式。 */
export type ReadingRef = string

export type TradeCondition =
  | Readonly<{
    kind: 'price'; instrument: EventTradeInstrument; comparator: 'above' | 'below'; levelRef: PriceLevelRef
    /** 缺省 `quote`；酉鸡新档在 G1 里必填，辰龙存量记录没有这个字段。 */
    confirmation?: PriceConfirmation
    windowMinutes?: number
  }>
  | Readonly<{ kind: 'reading-level'; reading: ReadingRef; comparator: 'above' | 'below'; level: number; windowMinutes?: number }>
  | Readonly<{ kind: 'reading-change'; reading: ReadingRef; comparator: 'above' | 'below'; delta: number; windowMinutes?: number }>

/** 条件求值的闭集原因码：读不到/判不出时具名，不写成「未命中」。 */
export const CONDITION_REASON_CODES = Object.freeze([
  'level-unknown',
  'baseline-unknown',
  'reading-missing',
  'quote-missing',
  'quote-stale',
  'instrument-unsupported',
  'close-not-yet',
  'close-missing',
  'close-stale',
  'session-closed',
  'reading-not-yet'
] as const)

export type ConditionReasonCode = (typeof CONDITION_REASON_CODES)[number]

export type TradeConditionEvaluation =
  | Readonly<{ state: 'met' }>
  | Readonly<{ state: 'not-met' }>
  | Readonly<{ state: 'undetermined'; reasonCode: ConditionReasonCode }>

export type TradeConditionReading =
  | Readonly<{ ok: true; value: number; observedAt?: string }>
  | Readonly<{ ok: false; reasonCode?: ConditionReasonCode }>

/** 该收线边界的收盘价；`observedAt` 必须正是要判的那根收线，否则按 `close-stale` 处理。 */
export type TradeConditionClosedPriceReading =
  | Readonly<{ ok: true; price: number; observedAt: string; resolution?: '5m' | '1h' }>
  | Readonly<{ ok: false; reason: PriceFailureReason }>

export type TradeConditionContext = Readonly<{
  /** 解析冻结快照里的价格档位；算不出（档位不开放 / 缺数据）回 undefined。 */
  resolvePriceLevel: (instrument: EventTradeInstrument, levelRef: PriceLevelRef) => number | undefined
  /** 现价：同源同品种当前点价；失败带价格失败码，由这里统一映射成条件求值闭集。 */
  readLivePrice: (instrument: EventTradeInstrument) => Promise<
    | Readonly<{ ok: true; price: number }>
    | Readonly<{ ok: false; reason: PriceFailureReason }>
  >
  /** 该收线边界（UTC 整点 / UTC 00:00Z）的收盘价；`quote` 条件不会调用它。 */
  readClosedPrice: (instrument: EventTradeInstrument, closeAt: string) => Promise<TradeConditionClosedPriceReading>
  /** 读数类条件读 owner 读口。 */
  readReading: (ref: ReadingRef) => Promise<TradeConditionReading>
  /** 进入时冻结的读数基准（reading-change 用）。 */
  readingBaseline: (ref: ReadingRef) => number | undefined
}>

/** 求值时刻与生效起点：`1h-close` / `utc-day-close` / 读数类条件用它判「这一根收线 / 这条读数是否已发生」。 */
export type TradeConditionEvaluationContext = Readonly<{
  evaluatedAt: string
  activeFrom?: string
}>

/** 价格读口失败码 → 条件求值原因码的唯一映射。 */
export function conditionReasonOfPriceFailure(reason: PriceFailureReason): ConditionReasonCode {
  if (reason === 'quote-stale') return 'quote-stale'
  if (reason === 'instrument-unsupported' || reason === 'symbol-not-in-pool') return 'instrument-unsupported'
  return 'quote-missing'
}

/** 收线读口失败码 → 条件求值原因码的唯一映射：休市不是缺，读不到/不是该收线分开。 */
export function conditionReasonOfClosedPriceFailure(reason: PriceFailureReason): ConditionReasonCode {
  if (reason === 'session-closed') return 'session-closed'
  if (reason === 'instrument-unsupported' || reason === 'symbol-not-in-pool') return 'instrument-unsupported'
  if (reason === 'quote-stale' || reason === 'bar-too-old' || reason === 'before-retention') return 'close-stale'
  return 'close-missing'
}

const HOUR_MS = 60 * 60 * 1_000
const DAY_MS = 24 * HOUR_MS

/** 到 `evaluatedAt` 为止应当判决的那根收线：1h 取 UTC 整点，日线取 UTC 00:00Z。 */
function dueCloseOf(confirmation: Exclude<PriceConfirmation, 'quote'>, evaluatedAt: string): string | undefined {
  const ms = Date.parse(evaluatedAt)
  if (!Number.isFinite(ms)) return undefined
  const step = confirmation === '1h-close' ? HOUR_MS : DAY_MS
  return new Date(Math.floor(ms / step) * step).toISOString()
}

function meets(comparator: 'above' | 'below', value: number, threshold: number): boolean {
  return comparator === 'above' ? value >= threshold : value <= threshold
}

/** 读数类条件只认 `activeFrom` 之后的新确认读数；发布前/发布时刻的读数不算。 */
function readingNotYet(observedAt: string | undefined, evaluation: TradeConditionEvaluationContext | undefined): boolean {
  if (evaluation?.activeFrom === undefined) return false
  // 给了生效起点却拿不到读数时刻：无法证明是发布后的新确认读数，按「还没有」处理，不当命中。
  if (observedAt === undefined) return true
  const observedMs = Date.parse(observedAt)
  const activeMs = Date.parse(evaluation.activeFrom)
  if (!Number.isFinite(observedMs) || !Number.isFinite(activeMs)) return true
  return observedMs <= activeMs
}

export async function evaluateTradeCondition(
  condition: TradeCondition,
  context: TradeConditionContext,
  evaluation?: TradeConditionEvaluationContext
): Promise<TradeConditionEvaluation> {
  if (condition.kind === 'price') {
    const level = context.resolvePriceLevel(condition.instrument, condition.levelRef)
    if (level === undefined) return { state: 'undetermined', reasonCode: 'level-unknown' }
    const confirmation = condition.confirmation ?? 'quote'
    if (confirmation === 'quote') {
      const reading = await context.readLivePrice(condition.instrument)
      if (!reading.ok) return { state: 'undetermined', reasonCode: conditionReasonOfPriceFailure(reading.reason) }
      return meets(condition.comparator, reading.price, level) ? { state: 'met' } : { state: 'not-met' }
    }
    const dueClose = evaluation === undefined ? undefined : dueCloseOf(confirmation, evaluation.evaluatedAt)
    if (dueClose === undefined) return { state: 'undetermined', reasonCode: 'close-not-yet' }
    if (evaluation?.activeFrom !== undefined) {
      const dueMs = Date.parse(dueClose)
      const activeMs = Date.parse(evaluation.activeFrom)
      // 第一根可确认收线必须严格晚于生效起点；还没到就还没收线。
      if (!Number.isFinite(dueMs) || !Number.isFinite(activeMs) || dueMs <= activeMs) {
        return { state: 'undetermined', reasonCode: 'close-not-yet' }
      }
    }
    const reading = await context.readClosedPrice(condition.instrument, dueClose)
    if (!reading.ok) return { state: 'undetermined', reasonCode: conditionReasonOfClosedPriceFailure(reading.reason) }
    // 读到的不是要判的那根收线：不拿早一根/晚一根顶。
    if (reading.observedAt !== dueClose) return { state: 'undetermined', reasonCode: 'close-stale' }
    return meets(condition.comparator, reading.price, level) ? { state: 'met' } : { state: 'not-met' }
  }
  if (condition.kind === 'reading-level') {
    const reading = await context.readReading(condition.reading)
    if (!reading.ok) return { state: 'undetermined', reasonCode: reading.reasonCode ?? 'reading-missing' }
    if (readingNotYet(reading.observedAt, evaluation)) return { state: 'undetermined', reasonCode: 'reading-not-yet' }
    return meets(condition.comparator, reading.value, condition.level) ? { state: 'met' } : { state: 'not-met' }
  }
  const baseline = context.readingBaseline(condition.reading)
  if (baseline === undefined) return { state: 'undetermined', reasonCode: 'baseline-unknown' }
  const reading = await context.readReading(condition.reading)
  if (!reading.ok) return { state: 'undetermined', reasonCode: reading.reasonCode ?? 'reading-missing' }
  if (readingNotYet(reading.observedAt, evaluation)) return { state: 'undetermined', reasonCode: 'reading-not-yet' }
  const change = reading.value - baseline
  return meets(condition.comparator, change, condition.delta) ? { state: 'met' } : { state: 'not-met' }
}
