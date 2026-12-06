import { describe, expect, it } from 'vitest'

import { sessionOpenSlicesOf } from './analysisSessionDialogueSlices'

/**
 * 每问只带它需要的那几样（用户 17:3x）。最要紧的是 Q3：只取 24 小时内的在场事件，
 * 不再把整份日历塞进去。
 */
const fact = (metric: string, asOf: string | null, value: unknown = '1') => ({ metric, value, unit: null, observedAt: asOf, ...(asOf === null ? {} : { asOf }) })

describe('盘口五问的读数切片', () => {
  it('splits price moves from positioning/flow readings', () => {
    const slices = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('price-return-2h', '2026-12-06T08:42:00.000Z'),
        fact('funding-rate-percent', '2026-12-06T08:00:00.000Z'),
        fact('etf-net-flow-usd', '2026-12-05T00:00:00.000Z')
      ]
    })
    const byId = new Map(slices.map(slice => [slice.id, slice.facts.map(f => f.metric)]))
    expect(byId.get('previous')).toEqual(['price-return-2h'])
    expect(byId.get('judgement')).toEqual(['funding-rate-percent', 'etf-net-flow-usd'])
    expect(byId.get('plan')).toEqual([])
    expect(byId.get('chip')).toEqual([])
  })

  it('keeps only events from the last 24 hours for Q3', () => {
    const slices = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('event-name', '2026-12-06T06:00:00.000Z', '非农'),
        fact('event-name', '2026-12-01T06:00:00.000Z', '上周的旧发布'),
        fact('event-name', null, '没有时间的')
      ]
    })
    const expectation = slices.find(slice => slice.id === 'expectation')!
    expect(expectation.facts.map(f => f.value)).toEqual(['非农'])
  })
})
