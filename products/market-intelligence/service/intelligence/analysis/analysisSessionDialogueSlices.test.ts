import { describe, expect, it } from 'vitest'

import { renderSessionSliceLines, sessionOpenSlicesOf } from './analysisSessionDialogueSlices'

/**
 * 每问只带它需要的那几样（用户 17:3x）。最要紧的是 Q3：只取 24 小时内的在场事件，
 * 不再把整份日历塞进去。
 */
const fact = (metric: string, asOf: string | null, value: unknown = '1') => ({ metric, value, unit: null, observedAt: asOf, ...(asOf === null ? {} : { asOf }) })

describe('盘口五问的读数切片', () => {
  it('gives the past-8-hours question only 8-hour readings', () => {
    const slices = sessionOpenSlicesOf({
      asOf: '2026-12-06T08:42:00.000Z',
      facts: [
        fact('price-return-8h', '2026-12-06T08:42:00.000Z', 2.79),
        // 别的窗口不许进这一问：给了它，模型就会拿 24 小时的数说成 8 小时。
        fact('price-return-2h', '2026-12-06T08:42:00.000Z'),
        fact('price-return-24h', '2026-12-06T08:42:00.000Z'),
        fact('funding-rate-percent', '2026-12-06T08:00:00.000Z'),
        fact('etf-net-flow-usd', '2026-12-05T00:00:00.000Z')
      ]
    })
    const byId = new Map(slices.map(slice => [slice.id, slice.facts.map(f => f.metric)]))
    expect(byId.get('previous')).toEqual(['price-return-8h'])
    expect(byId.get('judgement')).toEqual(['funding-rate-percent', 'etf-net-flow-usd'])
    expect(byId.get('plan')).toEqual([])
    expect(byId.get('chip')).toEqual([])
  })

  it('renders each reading as one human line and never leaks internal fields', () => {
    const lines = renderSessionSliceLines({
      facts: [{
        metric: 'price-return-15m', value: 0.1285, unit: 'percent', observedAt: '2026-12-06T10:10:00.000Z',
        subject: 'BTC', sourceLabel: 'binance-futures-positioning',
        evidenceRefId: 'query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172'
      }],
      factHandleById: new Map([['mi-fact-1', 'f1']]),
      evidenceHandleById: new Map([['query:binance-futures-positioning:cross-asset:BTC:price-return-15m:2026-12-06T10:10:00.000Z:172', 'e172']]),
      metricName: () => '15 分钟收益',
      clock: (iso) => iso.slice(11, 16)
    })
    expect(lines).toEqual(['[e172] BTC 15 分钟收益 0.13%，截至 10:10，binance-futures-positioning'])
    // 内部字段一个都不许出现在消息里。
    for (const banned of ['factId', 'comparability', 'confidence', 'freshness', 'asOf', 'domain']) {
      expect(lines[0]).not.toContain(banned)
    }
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
