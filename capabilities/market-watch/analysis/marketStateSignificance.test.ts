import { describe, expect, it } from 'vitest'

import {
  isMarketStateWeeklyRegimeTriggerKey,
  marketWatchSignificanceBypassTriggerKeys
} from './marketStateSignificance'

describe('market-watch 周档显著性旁路规则', () => {
  it('只认周档前缀，原因码是本包的 market-state-weekly', () => {
    const rule = marketWatchSignificanceBypassTriggerKeys[0]!
    expect(marketWatchSignificanceBypassTriggerKeys).toHaveLength(1)
    expect(rule.source).toBe('weekly-regime')
    expect(rule.reasonCode).toBe('market-state-weekly')
    expect(rule.matches('market-state.weekly.2026-W51')).toBe(true)
    expect(isMarketStateWeeklyRegimeTriggerKey('market-state.weekly.2026-W51')).toBe(true)
    expect(rule.matches('signal.market-state.sharp-move-btc')).toBe(false)
    expect(rule.matches('manual.refresh')).toBe(false)
    expect(rule.matches('schedule.asia.open')).toBe(false)
  })

  it('变化哈希取触发键本身', () => {
    const rule = marketWatchSignificanceBypassTriggerKeys[0]!
    expect(rule.changeHash({ triggerKey: 'market-state.weekly.2026-W51', utcDay: '2026-12-21' }))
      .toBe('market-state.weekly.2026-W51')
  })
})
