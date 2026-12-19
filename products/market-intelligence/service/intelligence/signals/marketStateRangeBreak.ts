/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/signals/marketStateRangeBreak.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  createRangeBreakSignalsQuery,
  evaluateRangeBreak,
  rangeBreakBufferPercent,
  rangeBreakCalendarOf,
  rangeBreakLegs,
  rangeBreakPolicy,
  rangeBreakRuleIds,
  rangeBreakSignals,
  rangeBreakUnavailableSignals,
  rangeBreakWindowDays,
  type RangeBreakBoundary,
  type RangeBreakDay,
  type RangeBreakDecision,
  type RangeBreakLeg,
  type RangeBreakLegInput,
  type RangeBreakLegResult,
  type RangeBreakReason,
  type RangeBreakTickReading
} from '@capabilities/market-watch'
