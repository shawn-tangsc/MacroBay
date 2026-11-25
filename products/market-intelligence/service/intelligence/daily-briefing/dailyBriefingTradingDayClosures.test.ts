import { describe, expect, it } from 'vitest'

import {
  readTradingDayClosures, readTradingDayClosuresWithBasis, tradingDayRuleFallback
} from './dailyBriefingTradingDayClosures'

const closures = { closed: new Set(['2026-11-26']), earlyClose: new Map([['2026-11-27', '13:00']]) }

describe('trading day closures reader (R47 §6.1)', () => {
  it('asks for both years a window can touch, once each', () => {
    const asked: number[][] = []
    const read = (years: readonly number[]) => { asked.push([...years]); return closures }
    expect(readTradingDayClosures(read, '2027-01-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')).toBe(closures)
    expect(asked).toEqual([[2027, 2026]])
    expect(readTradingDayClosures(read, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBe(closures)
    expect(asked[1]).toEqual([2026])
  })

  it('answers "no table" when the port is unwired or throws — the caller falls back to the rules', () => {
    expect(readTradingDayClosures(undefined, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBeUndefined()
    expect(readTradingDayClosures(() => { throw new Error('db locked') }, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBeUndefined()
  })
})

/**
 * **口径要留底**（R47 方案 §6.3 T2）：表不可用时计算退回规则是设计（fail-soft），
 * 但读者与日志必须能看出「这一次是规则算的」——否则近似就被当成源给的事实。
 *
 * 四种来路分开报，否则排查时分不清「没接线」「这一年没拉过」「库里读崩了」。
 */
describe('trading day basis is recorded, not inferred (R47 §6.3 T2)', () => {
  it('says source when the table answered, and never invents a fallback reason', () => {
    const result = readTradingDayClosuresWithBasis(
      () => closures, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')
    expect(result.basis).toBe('source')
    expect(result.closures).toBe(closures)
    expect(result.reason).toBeUndefined()
    expect(result.years).toEqual([2026])
  })

  it('names the exact reason when it falls back: not-wired / no-table / read-threw', () => {
    const notWired = readTradingDayClosuresWithBasis(undefined, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')
    expect(notWired).toMatchObject({ basis: 'rule', reason: 'not-wired' })
    expect(notWired.closures).toBeUndefined()
    const noTable = readTradingDayClosuresWithBasis(
      () => undefined, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')
    expect(noTable).toMatchObject({ basis: 'rule', reason: 'no-table' })
    expect(noTable.closures).toBeUndefined()
    const threw = readTradingDayClosuresWithBasis(
      () => { throw new Error('db locked') }, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')
    expect(threw).toMatchObject({ basis: 'rule', reason: 'read-threw' })
    expect(threw.closures).toBeUndefined()
  })

  it('emits one grep-able line with the day, the month and the source it fell back to', () => {
    const line = tradingDayRuleFallback({
      asOf: '2026-11-27T19:00:00.000Z',
      basis: 'rule', reason: 'no-table', years: [2026]
    })
    expect(line.marker).toBe('trading-day-rule-fallback')
    expect(line.day).toBe('2026-11-27')
    expect(line.month).toBe('2026-11')
    expect(line.source).toBe('rule')
    expect(line.basis).toBe('rule')
    expect(line.reason).toBe('no-table')
    expect(line.years).toEqual([2026])
  })
})
