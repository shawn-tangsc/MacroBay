/**
 * 兼容薄壳：公共只读「截至」语义已迁到 `capabilities/shared-contracts/asOfVisibility.ts`。
 *
 * 这里只把本读口契约的两个时间窗 caveat 码注入共享归一化函数，不含任何逻辑。
 */
import {
  MARKET_INTELLIGENCE_QUERY_CAVEATS,
  type MarketIntelligenceQueryCaveat,
  type MarketIntelligenceTimeBoundQueryInput
} from '@capabilities/intelligence/browser'
import {
  normalizeTimeWindow as normalizeSharedTimeWindow,
  type NormalizedTimeWindow as SharedNormalizedTimeWindow,
  type TimeWindowCaveatCodes
} from '@capabilities/shared-contracts'

export {
  compareIsoTime,
  isVisibleAsOf,
  isValidIsoTime,
  isWithinEventTimeWindow,
  normalizeMaxItems,
  VISIBLE_AT
} from '@capabilities/shared-contracts'

export type NormalizedTimeWindow = SharedNormalizedTimeWindow<MarketIntelligenceQueryCaveat>

const timeWindowCaveatCodes: TimeWindowCaveatCodes<MarketIntelligenceQueryCaveat> = {
  invalidVisibleTimestamp: MARKET_INTELLIGENCE_QUERY_CAVEATS.invalidVisibleTimestamp,
  explicitWindowOverrodeLookback: MARKET_INTELLIGENCE_QUERY_CAVEATS.explicitWindowOverrodeLookback
}

export function normalizeTimeWindow(input: MarketIntelligenceTimeBoundQueryInput): NormalizedTimeWindow {
  return normalizeSharedTimeWindow(input, timeWindowCaveatCodes)
}
