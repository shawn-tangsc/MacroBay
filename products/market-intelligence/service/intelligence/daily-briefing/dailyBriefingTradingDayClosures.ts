import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'
import { tradingDayDifferences } from '../macro-calendar/tradingDayCalendar'

/**
 * 交易日口径（R47 §6.1/§6.3）：表里有这一年的休市表就用表，没有就交给规则。
 *
 * 判据都在这一个模块里，调用点不再各判一次：
 * - **按读数与窗口起点两端的年份取**：跨年那两天，窗口起点在去年、读数是今年，只取一端会退化成规则；
 * - **同步读**：日报装配在同一轮里就要它，await 一次只会把「表不可用」变成「这一轮没有口径」；
 * - **失败一律当「没有表」**：计算的 fail-soft 是设计（R47 §0 第 6 条：可见 fail-closed、
 *   计算 fail-soft），但**必须留底**——`basis` 带出这次是表还是规则，调用点据此写
 *   `trading-day-rule-fallback`，不许把规则算出来的东西冒充成源给的事实。
 */

/** 为什么退回规则。四种来路分开报，否则排查时分不清「没接线 / 没拉过 / 读崩了」。 */
export type TradingDayFallbackReason = 'not-wired' | 'no-table' | 'read-threw'

export type TradingDayClosuresRead = Readonly<{
  /** 有表才有；`undefined` 与 `basis === 'rule'` 是同一件事的两面。 */
  closures?: UsEquityTradingDayClosures
  basis: 'source' | 'rule'
  /** 只有 `basis === 'rule'` 时给。 */
  reason?: TradingDayFallbackReason
  /** 这次问过的年份（两端的年，去重）。排查「该年有没有表」靠它。 */
  years: readonly number[]
}>

function yearsOf(asOf: string, windowStart: string): readonly number[] {
  return [...new Set([asOf, windowStart].map((instant) => Number(instant.slice(0, 4))))]
    .filter((year) => Number.isInteger(year))
}

export function readTradingDayClosuresWithBasis(
  read: ((years: readonly number[]) => UsEquityTradingDayClosures | undefined) | undefined,
  asOf: string,
  windowStart: string
): TradingDayClosuresRead {
  const years = yearsOf(asOf, windowStart)
  if (read === undefined) return Object.freeze({ basis: 'rule' as const, reason: 'not-wired' as const, years })
  let closures: UsEquityTradingDayClosures | undefined
  try {
    closures = read(years)
  } catch {
    return Object.freeze({ basis: 'rule' as const, reason: 'read-threw' as const, years })
  }
  return closures === undefined
    ? Object.freeze({ basis: 'rule' as const, reason: 'no-table' as const, years })
    : Object.freeze({ closures, basis: 'source' as const, years })
}

/** 只要表、不要 basis 的旧口：装配处不再用它，保留给只关心表的调用点。 */
export function readTradingDayClosures(
  read: ((years: readonly number[]) => UsEquityTradingDayClosures | undefined) | undefined,
  asOf: string,
  windowStart: string
): UsEquityTradingDayClosures | undefined {
  return readTradingDayClosuresWithBasis(read, asOf, windowStart).closures
}

/** 退回规则时那一条日志：**这一天、这个月、这次用的是规则**（R47 §6.3 T2）。 */
export function tradingDayRuleFallback(input: Readonly<{
  asOf: string
  basis: 'rule'
  reason: TradingDayFallbackReason
  years: readonly number[]
}>): Readonly<{
  marker: 'trading-day-rule-fallback'
  day: string
  month: string
  source: 'rule'
  basis: 'rule'
  reason: TradingDayFallbackReason
  years: readonly number[]
}> {
  return Object.freeze({
    marker: 'trading-day-rule-fallback' as const,
    day: input.asOf.slice(0, 10),
    month: input.asOf.slice(0, 7),
    source: 'rule' as const,
    basis: input.basis,
    reason: input.reason,
    years: input.years
  })
}

/**
 * 「规则说开市、表说休市」的按月核对（R47 §6.3）：**只报不修**——表是事实，规则是近似，
 * 看到差异记一笔，不改规则去追。
 *
 * 两边一致（含没有表）时返回 `undefined`：不写空日志，否则每天一行「今天没有差异」就是噪音。
 * `deviations` 逐天列出，日志里能直接指到是哪一天。
 */
export function tradingDayDifferenceDiagnostic(input: Readonly<{
  month: string
  asOf: string
  closures: UsEquityTradingDayClosures | undefined
}>): Readonly<{
  marker: 'trading-day-difference'
  month: string
  asOf: string
  deviations: ReturnType<typeof tradingDayDifferences>
}> | undefined {
  if (input.closures === undefined) return undefined
  const deviations = tradingDayDifferences(input.month, input.closures)
  if (deviations.length === 0) return undefined
  return Object.freeze({
    marker: 'trading-day-difference' as const,
    month: input.month,
    asOf: input.asOf,
    deviations
  })
}

/** 两个诊断共用一条出口：结构化 JSON，一行一条，能 grep 到 marker。 */
export function logTradingDayDiagnostic(line: Readonly<{ marker: string }>): void {
  console.log(JSON.stringify(line))
}
