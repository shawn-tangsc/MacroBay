import { describe, expect, it } from 'vitest'

import { moduleGateFor } from '@platform/ai/analysis-run/run/analysisModuleGates'

// 装配模块闸（configureAnalysisModuleGates 在这个模块的导入时执行）
import './analysisSignificanceGate'
import {
  analysisRunLineOf,
  automaticTriggerKeyRules,
  isGateEligible,
  isRegisteredTriggerKey,
  isSignalTriggerKey
} from './analysisTriggerSourcePolicy'

describe('event-trade 三档自动触发登记（辰龙事件交易 2026-12-25）', () => {
  const keys = ['event-trade.plan', 'event-trade.conclusion', 'event-trade.expiry-review'] as const

  it('三条键是已登记的自动触发来源，走 event 线，不过数据驱动的显著性闸', () => {
    for (const key of keys) {
      expect(isRegisteredTriggerKey(key), `${key} 应已登记`).toBe(true)
      expect(analysisRunLineOf(key), `${key} 应走 event 线`).toBe('event')
      expect(isGateEligible(key), `${key} 不应进显著性闸`).toBe(false)
      expect(isSignalTriggerKey(key)).toBe(false)
      expect(automaticTriggerKeyRules.some(rule => rule.matches(key))).toBe(true)
    }
    expect(isRegisteredTriggerKey('event-trade.unknown')).toBe(false)
  })

  it('三条键经宏观模块的 pass-through 模块闸解析（不会抛 analysis-trigger-key-unregistered）', () => {
    for (const key of keys) {
      const gate = moduleGateFor<{ triggerKey: string; asOf: string }>(key)
      expect(gate, `${key} 缺模块闸`).toBeDefined()
      expect(gate!({ triggerKey: key, asOf: '2026-12-25T00:00:00.000Z' }))
        .toMatchObject({ decision: 'queued' })
    }
    expect(moduleGateFor('event-trade.unknown')).toBeUndefined()
  })
})

describe('酉鸡新档与盘中复判触发登记（2026-12-26 技术契约 §2.6）', () => {
  it('schedule.daily.open 走定时线、已登记，不进显著性闸', () => {
    const key = 'schedule.daily.open'
    expect(isRegisteredTriggerKey(key), `${key} 应已登记`).toBe(true)
    expect(analysisRunLineOf(key)).toBe('scheduled')
    expect(isGateEligible(key)).toBe(false)
    expect(isSignalTriggerKey(key)).toBe(false)
    expect(automaticTriggerKeyRules.some(rule => rule.matches(key))).toBe(true)
  })

  it('market-open.intraday-review 走 event 线、已登记、不过闸', () => {
    const key = 'market-open.intraday-review'
    expect(isRegisteredTriggerKey(key), `${key} 应已登记`).toBe(true)
    expect(analysisRunLineOf(key)).toBe('event')
    expect(isGateEligible(key)).toBe(false)
    expect(isSignalTriggerKey(key)).toBe(false)
  })
})
