import { describe, expect, it } from 'vitest'

import {
  countCriticalFactBypassesToday,
  criticalFactBypassPolicy,
  decideQuietHoursBypass
} from './notificationBypassQualification'

function decide(overrides: Partial<Parameters<typeof decideQuietHoursBypass>[0]> = {}) {
  return decideQuietHoursBypass({
    insideQuietHours: true,
    approvedBypassQuietHours: true,
    diagnostic: false,
    criticalFact: true,
    criticalFactBypassesToday: 0,
    ...overrides
  })
}

describe('notificationBypassQualification', () => {
  it('does nothing outside quiet hours or without approval', () => {
    expect(decide({ insideQuietHours: false })).toEqual({ bypassed: false })
    expect(decide({ approvedBypassQuietHours: false })).toEqual({ bypassed: false })
  })

  it('lets a critical fact through at night and records why', () => {
    expect(decide({ criticalFactBypassesToday: 9 })).toEqual({ bypassed: true, qualification: 'critical-fact' })
  })

  it('downgrades — not drops — once the class daily budget is spent', () => {
    /* 第 11 条：`bypassed: false` 由计划器重算档位，中心那条照留（与每日上限「整条不发」不同）。 */
    const exhausted = decide({ criticalFactBypassesToday: criticalFactBypassPolicy.perClassDailyLimit })
    expect(exhausted).toEqual({ bypassed: false, suppressedReason: 'bypass-budget-exhausted' })
  })

  it('never lets a plain business event borrow the bypass', () => {
    expect(decide({ criticalFact: false })).toEqual({ bypassed: false })
  })

  it('keeps the test namespace to the diagnostic branch only', () => {
    expect(decide({ diagnostic: true, criticalFact: false, namespace: 'test' }))
      .toEqual({ bypassed: true, qualification: 'diagnostic' })
    /* 诊断事件不在测试命名空间里提交 → 不穿（生产者不能靠标记自己放行）。 */
    expect(decide({ diagnostic: true, criticalFact: false, namespace: 'product' })).toEqual({ bypassed: false })
    /* 关键事实是真事件，哪怕带了测试命名空间也不吃诊断那一支。 */
    expect(decide({ diagnostic: true, criticalFact: true, namespace: 'test', criticalFactBypassesToday: 10 }))
      .toEqual({ bypassed: true, qualification: 'diagnostic' })
  })

  it('counts today only, bypassed only, critical facts only', () => {
    const records = [
      { eventTypeId: 'market-intelligence.macro.event-landed', createdAt: '2026-11-27T03:00:00.000Z', quietHours: { bypassed: true } },
      { eventTypeId: 'market-intelligence.macro.event-landed', createdAt: '2026-11-27T04:00:00.000Z', quietHours: { bypassed: false } },
      { eventTypeId: 'market-intelligence.macro.event-landed', createdAt: '2026-11-26T23:59:00.000Z', quietHours: { bypassed: true } },
      { eventTypeId: 'market-intelligence.demo.test', createdAt: '2026-11-27T05:00:00.000Z', quietHours: { bypassed: true } }
    ]
    const count = countCriticalFactBypassesToday(records, {
      now: '2026-11-27T12:00:00.000Z',
      isCriticalFact: (eventTypeId) => eventTypeId === 'market-intelligence.macro.event-landed'
    })
    expect(count).toBe(1)
  })
})
