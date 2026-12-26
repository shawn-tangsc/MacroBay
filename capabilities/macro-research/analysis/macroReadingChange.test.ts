import { describe, expect, it } from 'vitest'

import { macroReadingChanged } from './macroReadingChange'

const fact = (metric: string, value: number | string, subject = 'us-treasury') => ({ metric, subject, value })
const base = [
  fact('us-10y-yield', 4.99, 'us-treasury'),
  fact('us-2y-yield', 4.81, 'us-treasury'),
  fact('us-10y-real-yield', 2.86, 'us-treasury'),
  fact('policy-implied-probability', 88, 'hike-25'),
  fact('policy-target-range', '4.00%-4.25%', 'fomc')
]
const with_ = (metric: string, value: number | string, subject?: string) =>
  [...base.filter(item => item.metric !== metric), fact(metric, value, subject)]

describe('辰龙宏观解读 · 有变化才写', () => {
  it('关键读数没动（门槛内）不重写', () => {
    expect(macroReadingChanged(base, base)).toBe(false)
    expect(macroReadingChanged(base, with_('us-10y-yield', 5.06))).toBe(false)
  })

  it('越过门槛的利率/政策变化算变化', () => {
    expect(macroReadingChanged(base, with_('us-10y-yield', 5.07))).toBe(true)
    expect(macroReadingChanged(base, with_('us-10y-real-yield', 2.96))).toBe(true)
    expect(macroReadingChanged(base, with_('policy-implied-probability', 98, 'hike-25'))).toBe(true)
  })

  it('政策事实变化（目标区间/票型等）算变化；当前读数全空不算变化', () => {
    expect(macroReadingChanged(base, with_('policy-target-range', '4.25%-4.50%', 'fomc'))).toBe(true)
    expect(macroReadingChanged(base, [fact('policy-last-decision-vote', '12-0', 'fomc'), ...base])).toBe(true)
    expect(macroReadingChanged(base, [])).toBe(false)
  })
})
