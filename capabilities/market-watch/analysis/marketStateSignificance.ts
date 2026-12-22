import type { SignificanceBypassTriggerKey } from '@platform/ai/analysis-run/run/analysisSignificanceGate'

import {
  MARKET_STATE_WEEKLY_REASON_CODE,
  MARKET_STATE_WEEKLY_TRIGGER_PREFIX
} from './marketStateTriggerKeys'

/**
 * 周档的显著性旁路规则（原产品 `analysisSignificanceGate` 的 weekly-regime 条目）。
 *
 * 周档按周定时触发，不缺显著性判断：它直接以触发键本身为变化哈希入队，
 * 原因码取本包的 `market-state-weekly`，判据只认周档前缀。
 */
export function isMarketStateWeeklyRegimeTriggerKey(triggerKey: string): boolean {
  return triggerKey.startsWith(MARKET_STATE_WEEKLY_TRIGGER_PREFIX)
}

export const marketWatchSignificanceBypassTriggerKeys: readonly SignificanceBypassTriggerKey[] = Object.freeze([
  Object.freeze({
    source: 'weekly-regime' as const,
    matches: isMarketStateWeeklyRegimeTriggerKey,
    reasonCode: MARKET_STATE_WEEKLY_REASON_CODE,
    changeHash: (input: Readonly<{ triggerKey: string; utcDay: string }>) => input.triggerKey
  })
])
