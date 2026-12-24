import { describe, expect, it } from 'vitest'

import { createMonkeyLeadJudgmentStore } from './monkeyLeadJudgmentStore'

describe('monkey_lead_judgment：按判定时刻读（含否）', () => {
  it('list 按 from/to 闭区间筛并按 judgedAt desc 排；reason 缺席不补空串', () => {
    const store = createMonkeyLeadJudgmentStore(':memory:')
    store.record({
      key: 'x-post:p1', contentSig: 'p1', affects: true, reason: '影响风险资产',
      affectedSymbols: ['BTC'], gaps: [], judgedAt: '2026-12-25T10:00:00.000Z'
    })
    store.record({
      key: 'x-post:p2', contentSig: 'p2', affects: false,
      affectedSymbols: [], gaps: [], judgedAt: '2026-12-25T11:00:00.000Z'
    })
    store.record({
      key: 'x-post:p3', contentSig: 'p3', affects: true,
      affectedSymbols: [], gaps: [], judgedAt: '2026-12-24T10:00:00.000Z'
    })
    expect(store.list({ from: '2026-12-25T00:00:00.000Z', to: '2026-12-25T23:59:59.999Z' })).toEqual([
      { key: 'x-post:p2', contentSig: 'p2', affects: false, affectedSymbols: [], gaps: [], judgedAt: '2026-12-25T11:00:00.000Z' },
      { key: 'x-post:p1', contentSig: 'p1', affects: true, reason: '影响风险资产', affectedSymbols: ['BTC'], gaps: [], judgedAt: '2026-12-25T10:00:00.000Z' }
    ])
    expect(store.list().map((row) => row.key)).toEqual(['x-post:p2', 'x-post:p1', 'x-post:p3'])
  })

  it('deleteByKey 返回被删行并移除；不存在返回 undefined', () => {
    const store = createMonkeyLeadJudgmentStore(':memory:')
    store.record({
      key: 'x-post:p1', contentSig: 'p1', affects: true, reason: '影响风险资产',
      affectedSymbols: ['BTC'], gaps: [], judgedAt: '2026-12-25T10:00:00.000Z'
    })
    const deleted = store.deleteByKey('x-post:p1')
    expect(deleted).toMatchObject({ key: 'x-post:p1', affects: true, reason: '影响风险资产' })
    expect(store.get('x-post:p1')).toBeUndefined()
    expect(store.deleteByKey('x-post:p1')).toBeUndefined()
  })
})
