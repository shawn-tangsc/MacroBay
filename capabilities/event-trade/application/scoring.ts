/**
 * 事件交易 · 确定性评分与纸面盈亏（辰龙技术契约 §9.4，0 次模型调用）。
 * 命中率 / 校准的唯一实现点；后续 retrospect 只读这里的读口。
 */
import type { ReviewOutcome } from '../contracts/eventTradeRecords'

export const REVIEW_OUTCOMES: readonly ReviewOutcome[] = Object.freeze(['hit', 'miss', 'stopped', 'unreviewed'])

/** 纸面盈亏百分比：买 exit/entry − 1，卖 1 − exit/entry；不乘投入档、不乘仓位。 */
export function returnPercentFor(action: 'buy' | 'sell', entryPrice: number, exitPrice: number): number {
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(exitPrice) || exitPrice <= 0) return Number.NaN
  const ratio = action === 'buy' ? exitPrice / entryPrice - 1 : 1 - exitPrice / entryPrice
  return ratio * 100
}

/**
 * 单条 Brier：`(directionProbability/100 − y)²`；y = 1 命中，y = 0 未命中或止损。
 * `unreviewed`（没核对成）不出 Brier、不进分母。
 */
export function brierScore(directionProbability: number, outcome: ReviewOutcome): number | undefined {
  if (outcome === 'unreviewed') return undefined
  if (!Number.isFinite(directionProbability) || directionProbability < 0 || directionProbability > 100) return undefined
  const p = directionProbability / 100
  const y = outcome === 'hit' ? 1 : 0
  return (p - y) ** 2
}

export function summarizeOutcomes(outcomes: readonly ReviewOutcome[]): Readonly<Record<ReviewOutcome, number>> {
  const counts: Record<ReviewOutcome, number> = { hit: 0, miss: 0, stopped: 0, unreviewed: 0 }
  for (const outcome of outcomes) counts[outcome] += 1
  return counts
}
