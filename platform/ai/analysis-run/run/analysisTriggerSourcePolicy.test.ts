import { describe, expect, it } from 'vitest'

import { createAnalysisTriggerSourcePolicy } from './analysisTriggerSourcePolicy'

/**
 * 日历发布分析（`release-initial` / `release-review`）是显式排期的事件窗口触发：
 * 必须走事件线（模块闸 pass-through 直接排队），不能因为 `macro-calendar` 是日历线而进显著性闸。
 * 2026-12-23 真机：这两条信号被闸门判 significance-below-threshold，等待行两小时后 window-expired。
 */
function policy(): ReturnType<typeof createAnalysisTriggerSourcePolicy> {
  return createAnalysisTriggerSourcePolicy({
    base: {
      version: 'test-policy',
      calendarTriggerCondition: 'high-importance-content-change',
      gateEligibleTriggerKeys: ['calendar.refresh'],
      signalTriggerKeyPattern: /^signal\.[a-z0-9]+(?:-[a-z0-9]+)*\.[a-z0-9]+(?:-[a-z0-9]+)*$/,
      gateExemptTriggerKeys: ['manual.refresh', 'manual.initial', 'news.manual']
    },
    weeklyRegimeTriggerKeyPrefix: 'weekly-regime.',
    dailyMacroTriggerKey: 'macro-daily',
    signalModuleIds: ['macro-calendar', 'market-state'],
    signalRulePhases: { 'release-initial': 'initial', 'release-review': 'review' },
    calendarLineModuleId: 'macro-calendar',
    isScheduledSlotTriggerKey: () => false,
    eventLineTriggerKeys: ['event-trade.plan', 'event-trade.conclusion', 'event-trade.expiry-review']
  })
}

describe('analysisTriggerSourcePolicy.analysisRunLineOf', () => {
  it('日历发布信号走事件线，不再被当成日历线过显著性闸', () => {
    expect(policy().analysisRunLineOf('signal.macro-calendar.release-initial')).toBe('event')
    expect(policy().analysisRunLineOf('signal.macro-calendar.release-review')).toBe('event')
  })

  it('其余 macro-calendar 信号与非日历信号保持原判', () => {
    expect(policy().analysisRunLineOf('signal.macro-calendar.macro-surprise')).toBe('calendar')
    expect(policy().analysisRunLineOf('signal.market-state.sharp-move')).toBe('event')
    expect(policy().analysisRunLineOf('calendar.refresh')).toBe('calendar')
  })

  it('event-trade 三档是已登记的自动触发来源、走 event 线（不过显著性闸）', () => {
    const current = policy()
    for (const key of ['event-trade.plan', 'event-trade.conclusion', 'event-trade.expiry-review']) {
      expect(current.analysisRunLineOf(key)).toBe('event')
      expect(current.automaticTriggerKeyRules.some(rule => rule.matches(key))).toBe(true)
      expect(current.isSignalTriggerKey(key)).toBe(false)
    }
    // 精确键，不是前缀认领：未登记的 event-trade 风格键仍不认
    expect(current.analysisRunLineOf('event-trade.unknown')).toBe('calendar')
    expect(current.automaticTriggerKeyRules.some(rule => rule.matches('event-trade.unknown'))).toBe(false)
  })
})
