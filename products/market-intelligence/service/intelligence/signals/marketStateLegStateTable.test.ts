import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { createMarketStateLegStateTable } from './marketStateLegStateTable'

/**
 * 腿状态的最小状态表：**同一状态持续时起拍桶不动**。
 *
 * 这条定死了通知的「同一状态只推一次」：键里带的是 `sinceBucket`，它每拍往前挪一格，同一段中断就会
 * 每拍推一条、八条日限中午就吃光——而恢复那条恰恰最该到。
 */
const TICK = '2026-11-30T01:15:00.000Z'
const NEXT_TICK = '2026-11-30T01:30:00.000Z'
const NOW = '2026-11-30T01:15:01.000Z'

const table = () => createMarketStateLegStateTable(new DatabaseSync(':memory:'))

describe('marketStateLegStateTable', () => {
  it('records the first state with the tick it started on', () => {
    const store = table()
    const rows = store.record({
      legStates: { btc: { state: 'missing', reason: 'gap' }, eth: { state: 'read' } },
      tickBucketStart: TICK,
      updatedAt: NOW
    })
    const btc = rows.find(row => row.leg === 'btc')!
    expect(btc).toMatchObject({ state: 'missing', reason: 'gap', sinceBucket: TICK })
    expect(rows.find(row => row.leg === 'eth')).toMatchObject({ state: 'available', sinceBucket: TICK })
    expect(rows.find(row => row.leg === 'eth')!.reason).toBeUndefined()
  })

  it('keeps the start bucket while the state lasts', () => {
    const store = table()
    store.record({ legStates: { btc: { state: 'missing', reason: 'gap' } }, tickBucketStart: TICK, updatedAt: NOW })
    // 下一拍还是缺、原因也一样：起点不许往前挪，否则键每拍都变、通知重复推。
    const rows = store.record({
      legStates: { btc: { state: 'missing', reason: 'gap' } }, tickBucketStart: NEXT_TICK, updatedAt: NOW
    })
    expect(rows.find(row => row.leg === 'btc')!.sinceBucket).toBe(TICK)
  })

  it('moves the start bucket when the state or its reason changes', () => {
    const store = table()
    store.record({ legStates: { btc: { state: 'missing', reason: 'gap' } }, tickBucketStart: TICK, updatedAt: NOW })
    // gap → failed：原因变了就是另一次状态变化，键与正文都该换成新拍。
    const rows = store.record({
      legStates: { btc: { state: 'missing', reason: 'failed' } }, tickBucketStart: NEXT_TICK, updatedAt: NOW
    })
    expect(rows.find(row => row.leg === 'btc')).toMatchObject({ reason: 'failed', sinceBucket: NEXT_TICK })
  })

  it('gives the recovery judgment the last landed states, and null before anything was written', () => {
    const store = table()
    expect(store.previousLanded()).toBeNull()
    store.record({ legStates: { btc: { state: 'missing', reason: 'gap' } }, tickBucketStart: TICK, updatedAt: NOW })
    // 这一拍没出现的腿同样记 `missing`（「根本没有读到」不是「读到了没事」）。
    expect(store.previousLanded()).toEqual({ btc: 'missing', dxy: 'missing', eth: 'missing', gold: 'missing', index: 'missing' })
  })

  it('is idempotent to create twice', () => {
    const database = new DatabaseSync(':memory:')
    const first = createMarketStateLegStateTable(database)
    expect(() => first.ensure()).not.toThrow()
    first.record({ legStates: { btc: { state: 'read' } }, tickBucketStart: TICK, updatedAt: NOW })
    // 再建一次不许清空已有行（幂等迁移：只插入不删表）。
    expect(createMarketStateLegStateTable(database).read()).toHaveLength(5)
  })
})
