import { describe, expect, it } from 'vitest'

import { marketStateSharpMoveRuleIds } from '../signals/marketStateSignals'
import { rangeBreakRuleIds } from '../signals/marketStateRangeBreak'
import { readingChangeRuleIds } from '../signals/marketStateReadingChange'
import {
  isMarketStateLegReadingFact, marketStateRulesWithoutLeg, marketStateTriggerLegOf, marketStateTriggerLegRuleIds
} from './marketStateTriggerLeg'

/**
 * 规则名 → 腿的**两边相等**守卫（R44）。
 *
 * 写入方是信号线（急动、区间破位、读数翻面三张表），校验器读的是这份只读副本；任何一边加腿，
 * 这一条先红——否则新增的那条腿要么判不出（静默不适用），要么判错腿（合规输出被判拒）。
 */
describe('market-state trigger legs', () => {
  it('mirrors every rule the producers emit, and nothing else', () => {
    const withLeg = [...Object.values(marketStateSharpMoveRuleIds), ...Object.values(rangeBreakRuleIds)]
    expect(Object.keys(marketStateTriggerLegRuleIds).sort()).toEqual([...withLeg].sort())
    expect([...marketStateRulesWithoutLeg]).toEqual(Object.values(readingChangeRuleIds))
  })

  it('keeps the same leg for the same suffix across both rule families', () => {
    for (const [leg, ruleId] of Object.entries(marketStateSharpMoveRuleIds)) {
      expect(marketStateTriggerLegOf(ruleId)).toEqual({ kind: 'leg', leg: leg === 'index' ? 'index' : leg })
    }
    for (const [leg, ruleId] of Object.entries(rangeBreakRuleIds)) {
      expect(marketStateTriggerLegOf(ruleId)).toEqual({ kind: 'leg', leg: leg === 'index' ? 'index' : leg })
    }
  })

  it('says out loud when a rule has no leg, and refuses to guess an unknown one', () => {
    expect(marketStateTriggerLegOf('reading-flip')).toEqual({ kind: 'no-leg' })
    expect(marketStateTriggerLegOf('reading-no-match')).toEqual({ kind: 'no-leg' })
    expect(marketStateTriggerLegOf('not-a-rule')).toEqual({ kind: 'unknown' })
  })

  it('recognises a leg by the fact identity, never by the numbers', () => {
    // 纳指这条腿两种读数都算（真实指数与代币化代理），其余按主体精确匹配。
    expect(isMarketStateLegReadingFact({ domain: 'cross-asset', subject: 'USTEC' }, 'index')).toBe(true)
    expect(isMarketStateLegReadingFact({ domain: 'cross-asset', subject: 'QQQUSDT' }, 'index')).toBe(true)
    expect(isMarketStateLegReadingFact({ domain: 'cross-asset', subject: 'BTC' }, 'btc')).toBe(true)
    expect(isMarketStateLegReadingFact({ domain: 'cross-asset', subject: 'BTC' }, 'index')).toBe(false)
    expect(isMarketStateLegReadingFact({ domain: 'macro', subject: 'usd-index' }, 'dxy')).toBe(true)
    expect(isMarketStateLegReadingFact({ domain: 'macro', subject: 'gold' }, 'gold')).toBe(true)
    expect(isMarketStateLegReadingFact({ domain: 'macro', subject: 'gold' }, 'dxy')).toBe(false)
  })
})
