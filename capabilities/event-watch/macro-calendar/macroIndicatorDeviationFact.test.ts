import { describe, expect, it } from 'vitest'

import {
  macroIndicatorDeviationFactOf, macroIndicatorDeviationFacts,
  type MacroIndicatorDeviationFact
} from './macroIndicatorDeviationFact'
import type { MacroIndicatorCardFact } from '@capabilities/event-watch/browser'

/**
 * **「偏离预期」的事实**：只出读数，不发通知、不拼句子。
 *
 * 四条边界各有用例：符合预期不出、四样缺一不出、方向与容差跟卡片同一处、
 * 数字与显示串同源（通知侧不再四舍五入）。
 */

const fact = (over: Partial<MacroIndicatorCardFact> = {}): MacroIndicatorCardFact => ({
  metricKey: 'US.CORE_PCE.SA.YOY',
  state: 'provided',
  period: '2026-10',
  value: 3.3,
  unit: 'percent',
  releasedAt: '2026-11-25T13:30:00.000Z',
  consensus: { value: 3.2, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' },
  source: '0xrouter',
  ...over
})

describe('macroIndicatorDeviationFacts', () => {
  it('turns a landed deviation into one reusable reading with value, expectation, direction and amount', () => {
    const deviation = macroIndicatorDeviationFactOf(fact()) as MacroIndicatorDeviationFact
    expect(deviation).toEqual({
      metricKey: 'US.CORE_PCE.SA.YOY',
      tier: 1,
      period: '2026-10',
      releasedAt: '2026-11-25T13:30:00.000Z',
      actual: '3.3%',
      consensus: '3.2%',
      consensusAsOf: '2026-11-25T13:46:30.675Z',
      direction: 'above',
      amount: 0.1,
      amountUnit: 'pp',
      amountDisplay: '+0.1pp',
      source: '0xrouter'
    })
  })

  it('does not emit a fact when the card calls it "in line" — the two surfaces must not disagree', () => {
    // 3.8 对 3.8：卡片写「符合预期」，通知里不许说偏离。
    expect(macroIndicatorDeviationFactOf(fact({ value: 3.8, consensus: { value: 3.8, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' } })))
      .toBeUndefined()
    // 0.29252 对 0.3：按显示精度就是同一个数（差 0.00748 ≤ 0.05pp）。
    expect(macroIndicatorDeviationFactOf(fact({
      metricKey: 'US.CORE_PCE.SA.MOM', value: 0.29252,
      consensus: { value: 0.3, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' }
    }))).toBeUndefined()
  })

  it('reports a below-expectation deviation with the sign a reader sees', () => {
    const deviation = macroIndicatorDeviationFactOf(fact({
      value: 3.14243, consensus: { value: 3.2, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' }
    })) as MacroIndicatorDeviationFact
    expect(deviation.direction).toBe('below')
    expect(deviation.amount).toBe(0.1)
    expect(deviation.amountDisplay).toBe('−0.1pp')
  })

  it('keeps thousands in K, not percent', () => {
    const deviation = macroIndicatorDeviationFactOf(fact({
      metricKey: 'US.NONFARM.SA.CHANGE', value: 165, unit: 'thousands',
      consensus: { value: 170, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' }
    })) as MacroIndicatorDeviationFact
    expect(deviation.direction).toBe('below')
    expect(deviation.amount).toBe(5)
    expect(deviation.amountUnit).toBe('K')
    expect(deviation.amountDisplay).toBe('−5K')
    expect(deviation.actual).toBe('+165K')
  })

  it('emits nothing when any of the four inputs is missing', () => {
    expect(macroIndicatorDeviationFactOf(fact({ value: undefined }))).toBeUndefined()
    expect(macroIndicatorDeviationFactOf(fact({ period: undefined }))).toBeUndefined()
    expect(macroIndicatorDeviationFactOf(fact({ consensus: undefined }))).toBeUndefined()
    expect(macroIndicatorDeviationFactOf(fact({ state: 'missing-current', value: undefined }))).toBeUndefined()
  })

  it('keeps the card row order and drops the cells that are not deviations', () => {
    const deviations = macroIndicatorDeviationFacts([
      fact(),
      fact({ metricKey: 'US.PCE.SA.YOY', value: 3.8, consensus: { value: 3.8, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' } }),
      fact({ metricKey: 'US.PCE.SA.MOM', value: 0.3175, consensus: { value: 0.3, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' } }),
      fact({ metricKey: 'US.CORE_PCE.SA.MOM', value: 0.29252, consensus: { value: 0.3, provenance: 'source-survey', asOf: '2026-11-25T13:46:30.675Z' } })
    ])
    expect(deviations.map((deviation) => deviation.metricKey)).toEqual(['US.CORE_PCE.SA.YOY'])
  })
})
