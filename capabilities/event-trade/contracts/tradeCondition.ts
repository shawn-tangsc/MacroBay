/**
 * 事件交易 · 条件判定契约（辰龙技术契约 §2.6 / §9.1）。
 *
 * 酉鸡 InvalidationCondition 与辰龙 StopCondition 是同一个概念，共用这一份形状与判定器。
 * 条件只表达「什么情况下不算数 / 什么条件才算数」，判定是确定性的，不调模型。
 */
import type { PriceFailureReason } from '@capabilities/shared-contracts'
import type { EventTradeInstrument } from './assetConfig'

export type PriceLevelRef = 'start-price' | '24h-high' | '24h-low' | '7d-high' | '7d-low'

/** `capability:metric:subject`，与酉鸡 watchableReadings 同格式。 */
export type ReadingRef = string

export type TradeCondition =
  | Readonly<{ kind: 'price'; instrument: EventTradeInstrument; comparator: 'above' | 'below'; levelRef: PriceLevelRef; windowMinutes?: number }>
  | Readonly<{ kind: 'reading-level'; reading: ReadingRef; comparator: 'above' | 'below'; level: number; windowMinutes?: number }>
  | Readonly<{ kind: 'reading-change'; reading: ReadingRef; comparator: 'above' | 'below'; delta: number; windowMinutes?: number }>

/** 条件求值的闭集原因码：读不到/判不出时具名，不写成「未命中」。 */
export const CONDITION_REASON_CODES = Object.freeze([
  'level-unknown',
  'baseline-unknown',
  'reading-missing',
  'quote-missing',
  'quote-stale',
  'instrument-unsupported'
] as const)

export type ConditionReasonCode = (typeof CONDITION_REASON_CODES)[number]

export type TradeConditionEvaluation =
  | Readonly<{ state: 'met' }>
  | Readonly<{ state: 'not-met' }>
  | Readonly<{ state: 'undetermined'; reasonCode: ConditionReasonCode }>

export type TradeConditionReading =
  | Readonly<{ ok: true; value: number }>
  | Readonly<{ ok: false; reasonCode?: ConditionReasonCode }>

export type TradeConditionContext = Readonly<{
  /** 解析冻结快照里的价格档位；算不出（档位不开放 / 缺数据）回 undefined。 */
  resolvePriceLevel: (instrument: EventTradeInstrument, levelRef: PriceLevelRef) => number | undefined
  /** 现价：同源同品种当前点价；失败带价格失败码，由这里统一映射成条件求值闭集。 */
  readLivePrice: (instrument: EventTradeInstrument) => Promise<
    | Readonly<{ ok: true; price: number }>
    | Readonly<{ ok: false; reason: PriceFailureReason }>
  >
  /** 读数类条件读 owner 读口。 */
  readReading: (ref: ReadingRef) => Promise<TradeConditionReading>
  /** 进入时冻结的读数基准（reading-change 用）。 */
  readingBaseline: (ref: ReadingRef) => number | undefined
}>

/** 价格读口失败码 → 条件求值原因码的唯一映射。 */
export function conditionReasonOfPriceFailure(reason: PriceFailureReason): ConditionReasonCode {
  if (reason === 'quote-stale') return 'quote-stale'
  if (reason === 'instrument-unsupported' || reason === 'symbol-not-in-pool') return 'instrument-unsupported'
  return 'quote-missing'
}

function meets(comparator: 'above' | 'below', value: number, threshold: number): boolean {
  return comparator === 'above' ? value > threshold : value < threshold
}

export async function evaluateTradeCondition(
  condition: TradeCondition,
  context: TradeConditionContext
): Promise<TradeConditionEvaluation> {
  if (condition.kind === 'price') {
    const level = context.resolvePriceLevel(condition.instrument, condition.levelRef)
    if (level === undefined) return { state: 'undetermined', reasonCode: 'level-unknown' }
    const reading = await context.readLivePrice(condition.instrument)
    if (!reading.ok) return { state: 'undetermined', reasonCode: conditionReasonOfPriceFailure(reading.reason) }
    return meets(condition.comparator, reading.price, level) ? { state: 'met' } : { state: 'not-met' }
  }
  if (condition.kind === 'reading-level') {
    const reading = await context.readReading(condition.reading)
    if (!reading.ok) return { state: 'undetermined', reasonCode: reading.reasonCode ?? 'reading-missing' }
    return meets(condition.comparator, reading.value, condition.level) ? { state: 'met' } : { state: 'not-met' }
  }
  const baseline = context.readingBaseline(condition.reading)
  if (baseline === undefined) return { state: 'undetermined', reasonCode: 'baseline-unknown' }
  const reading = await context.readReading(condition.reading)
  if (!reading.ok) return { state: 'undetermined', reasonCode: reading.reasonCode ?? 'reading-missing' }
  const change = reading.value - baseline
  return meets(condition.comparator, change, condition.delta) ? { state: 'met' } : { state: 'not-met' }
}
