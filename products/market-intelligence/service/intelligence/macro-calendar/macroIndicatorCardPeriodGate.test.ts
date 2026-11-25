import { describe, expect, it } from 'vitest'

import type { MacroIndicatorCardFact, MacroIndicatorCardKey } from './macroIndicatorCardFacts'
import { planMacroIndicatorCardPeriods, type MacroIndicatorPeriodValue } from './macroIndicatorCardPeriodGate'

/**
 * 期次闸的判据只有一条：**四格同期**（架构师 2026-11-25 裁定）。
 *
 * 用例按真库今天的形状构造：PCE 的年率两格在 10 月有值、月率两格还停在 9 月（补值没到），
 * 卡片不许把 10 月的年率配上 9 月的月率，必须整卡退回 9 月（上一期是齐的）。
 */

const pceKeys = ['US.PCE.SA.YOY', 'US.PCE.SA.MOM', 'US.CORE_PCE.SA.YOY', 'US.CORE_PCE.SA.MOM'] as const
const cpiKeys = ['US.CPI.NSA.YOY', 'US.CPI.SA.MOM', 'US.CORE_CPI.NSA.YOY', 'US.CORE_CPI.SA.MOM'] as const

function fact(metricKey: MacroIndicatorCardKey, over: Partial<MacroIndicatorCardFact> = {}): MacroIndicatorCardFact {
  return {
    metricKey, state: 'provided', value: 1, period: '2026-09',
    releasedAt: '2026-10-29T12:30:00.000Z', unit: 'percent', ...over
  }
}

function ladder(entries: Readonly<Record<string, readonly [period: string, value: number][]>>): ReadonlyMap<string, readonly MacroIndicatorPeriodValue[]> {
  return new Map(Object.entries(entries).map(([key, rows]) => [key, rows.map(([period, value]) => ({
    period, value, releasedAt: `${period}-01T12:30:00.000Z`, providerId: 'macro-calendar-bea'
  }))]))
}

describe('planMacroIndicatorCardPeriods', () => {
  it('plans nothing for a card whose four cells already share a period', () => {
    const facts = pceKeys.map((key) => fact(key))
    expect(planMacroIndicatorCardPeriods({ facts, ladder: ladder({}) })).toEqual([])
  })

  it('folds the whole card back to the previous complete period when the year-over-year legs are a month ahead', () => {
    // 年率两格已经是 2026-10（BEA 发布行的值），月率两格还停在 2026-09（FRED 补值没到）。
    const facts = [
      fact('US.PCE.SA.YOY', { period: '2026-10', value: 3.84459, releasedAt: '2026-11-25T13:30:00.000Z' }),
      fact('US.PCE.SA.MOM', { period: '2026-09', value: 0.49084 }),
      fact('US.CORE_PCE.SA.YOY', { period: '2026-10', value: 3.26112, releasedAt: '2026-11-25T13:30:00.000Z' }),
      fact('US.CORE_PCE.SA.MOM', { period: '2026-09', value: 0.31650 })
    ]
    const plans = planMacroIndicatorCardPeriods({
      facts,
      ladder: ladder({
        'US.PCE.SA.YOY': [['2026-10', 3.84459], ['2026-09', 3.66925], ['2026-08', 3.44418]],
        'US.PCE.SA.MOM': [['2026-09', 0.49084], ['2026-08', 0.32320]],
        'US.CORE_PCE.SA.YOY': [['2026-10', 3.26112], ['2026-09', 3.12116], ['2026-08', 3.03444]],
        'US.CORE_PCE.SA.MOM': [['2026-09', 0.31650], ['2026-08', 0.26201]]
      })
    })

    // 整组退到 9 月；只有超前那两格要补，已经在那期的两格不动。
    expect(plans).toEqual([{ period: '2026-09', fills: ['US.PCE.SA.YOY', 'US.CORE_PCE.SA.YOY'] }])
  })

  it('keeps a period whose missing cells carry an explained reason for that same period', () => {
    // CPI 2026-10：年率两格是「无此数据」（2025-10 从未发布），月率两格有值——三格缺一不算混期。
    const facts = [
      fact('US.CPI.NSA.YOY', { state: 'missing-current', value: undefined, period: '2026-10', gap: { missing: { reason: 'structural-no-source', period: '2026-10' } } }),
      fact('US.CPI.SA.MOM', { period: '2026-10', value: 0.4 }),
      fact('US.CORE_CPI.NSA.YOY', { state: 'missing-current', value: undefined, period: '2026-10', gap: { missing: { reason: 'structural-no-source', period: '2026-10' } } }),
      fact('US.CORE_CPI.SA.MOM', { period: '2026-10', value: 0.3 })
    ]
    expect(planMacroIndicatorCardPeriods({
      facts,
      ladder: ladder({
        'US.CPI.NSA.YOY': [['2026-10', 3.7], ['2026-09', 3.7]],
        'US.CPI.SA.MOM': [['2026-10', 0.4], ['2026-09', 0.6]],
        'US.CORE_CPI.NSA.YOY': [['2026-10', 2.6], ['2026-09', 2.6]],
        'US.CORE_CPI.SA.MOM': [['2026-10', 0.3], ['2026-09', 0.3]]
      })
    })).toEqual([])
  })

  it('does not let a missing reason from another period stand in for this one', () => {
    const facts = [
      fact('US.CPI.NSA.YOY', { state: 'missing-current', value: undefined, period: '2026-10', gap: { missing: { reason: 'source-no-value', period: '2026-11' } } }),
      fact('US.CPI.SA.MOM', { period: '2026-10', value: 0.4 }),
      fact('US.CORE_CPI.NSA.YOY', { period: '2026-10', value: 2.6 }),
      fact('US.CORE_CPI.SA.MOM', { period: '2026-09', value: 0.3 })
    ]
    // 11 月那条缺值不是 10 月的说法，所以 10 月那一格得靠标准表 10 月那一行补。
    expect(planMacroIndicatorCardPeriods({
      facts,
      ladder: ladder({
        'US.CPI.NSA.YOY': [['2026-10', 3.7], ['2026-09', 3.4]],
        'US.CPI.SA.MOM': [['2026-10', 0.4], ['2026-09', 0.6]],
        'US.CORE_CPI.NSA.YOY': [['2026-10', 2.6], ['2026-09', 2.5]],
        'US.CORE_CPI.SA.MOM': [['2026-10', 0.3], ['2026-09', 0.3]]
      })
    // 核心月率那格也还停在 9 月，一起从 10 月那一行补。
    })).toEqual([{ period: '2026-10', fills: ['US.CPI.NSA.YOY', 'US.CORE_CPI.SA.MOM'] }])
  })

  it('plans nothing when no period can be completed instead of inventing one', () => {
    const facts = [
      fact('US.PCE.SA.YOY', { period: '2026-10', value: 3.84459 }),
      fact('US.PCE.SA.MOM', { period: '2026-09', value: 0.49084 }),
      fact('US.CORE_PCE.SA.YOY', { period: '2026-10', value: 3.26112 }),
      fact('US.CORE_PCE.SA.MOM', { period: '2026-09', value: 0.31650 })
    ]
    // 逐期读数里 9 月只有两格：凑不齐就不动，不把 10 月的年率抹掉、也不造一个假齐整期。
    expect(planMacroIndicatorCardPeriods({
      facts,
      ladder: ladder({
        'US.PCE.SA.YOY': [['2026-10', 3.84459]],
        'US.PCE.SA.MOM': [['2026-09', 0.49084]],
        'US.CORE_PCE.SA.YOY': [['2026-10', 3.26112]],
        'US.CORE_PCE.SA.MOM': [['2026-09', 0.31650]]
      })
    })).toEqual([])
  })

  it('does not gate a card whose read is still incomplete', () => {
    const facts = [
      fact('US.PCE.SA.YOY', { period: '2026-10', value: 3.84459 }),
      fact('US.PCE.SA.MOM', { period: '2026-09', value: 0.49084 }),
      { metricKey: 'US.CORE_PCE.SA.YOY', state: 'not-recorded' } as MacroIndicatorCardFact,
      fact('US.CORE_PCE.SA.MOM', { period: '2026-09', value: 0.31650 })
    ]
    expect(planMacroIndicatorCardPeriods({ facts, ladder: ladder({}) })).toEqual([])
  })

  it('only gates the group that is mixed, never its neighbours', () => {
    const facts = [
      ...cpiKeys.map((key) => fact(key, { period: '2026-10' })),
      ...pceKeys.map((key) => fact(key, { period: key.includes('.MOM') ? '2026-09' : '2026-10' }))
    ]
    const plans = planMacroIndicatorCardPeriods({
      facts,
      ladder: ladder({
        'US.PCE.SA.YOY': [['2026-09', 3.66925]],
        'US.CORE_PCE.SA.YOY': [['2026-09', 3.12116]]
      })
    })
    expect(plans).toEqual([{ period: '2026-09', fills: ['US.PCE.SA.YOY', 'US.CORE_PCE.SA.YOY'] }])
  })
})
