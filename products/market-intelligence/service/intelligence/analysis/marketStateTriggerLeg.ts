/**
 * 搬迁转发壳（A4 `market-watch`）：正文在 `capabilities/market-watch/analysis/marketStateTriggerLeg.ts`。
 *
 * 产品旧消费方这一轮一行不改；A9 删旧时删本文件。
 */
export {
  isMarketStateLegReadingFact,
  marketStateLegReadingFacts,
  marketStateRulesWithoutLeg,
  marketStateTriggerLegOf,
  marketStateTriggerLegRuleIds,
  marketStateTriggerLegVerdict,
  marketStateTriggerLegs,
  type MarketStateLegFactIdentity,
  type MarketStateTriggerLeg,
  type MarketStateTriggerLegReading
} from '@capabilities/market-watch'
