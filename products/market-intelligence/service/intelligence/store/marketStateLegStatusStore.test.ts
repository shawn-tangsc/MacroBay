import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { createMarketStateLegStatusStore } from './marketStateLegStatusStore'

/**
 * 「同一状态只推一次」的根在 `since_bucket`：状态没变它就不许前进。
 *
 * 这条不是内部实现细节——它一旦前进，读者就会收到一条「腿又断了」的通知，而那条腿其实已经断了
 * 三天。所以用例钉的是**桶**，不是「写没写进去」。
 */
const store = () => createMarketStateLegStatusStore(new DatabaseSync(':memory:'))
const at = '2026-11-30T12:45:00.000Z'

describe('market state leg status store', () => {
  it('starts empty, so the first tick reads every leg as new', () => {
    expect(store().listLanded().size).toBe(0)
  })

  it('keeps the bucket when the state has not changed', () => {
    const s = store()
    expect(s.land({ leg: 'BTC', state: 'gap', bucket: '2026-11-30T12:30:00.000Z', updatedAt: at }).changed).toBe(true)
    // 同一状态再写一拍：只是「还在断」，桶不许前进，否则同一段中断会被再推一条。
    const again = s.land({ leg: 'BTC', state: 'gap', bucket: '2026-11-30T12:45:00.000Z', updatedAt: at })
    expect(again.changed).toBe(false)
    expect(again.sinceBucket).toBe('2026-11-30T12:30:00.000Z')
    expect(s.listLanded().get('BTC')?.sinceBucket).toBe('2026-11-30T12:30:00.000Z')
  })

  it('advances the bucket on each real state change: gap → failed → readable', () => {
    const s = store()
    s.land({ leg: 'BTC', state: 'gap', bucket: 'b1', updatedAt: at })
    expect(s.land({ leg: 'BTC', state: 'failed', bucket: 'b2', updatedAt: at })).toEqual({ changed: true, sinceBucket: 'b2' })
    expect(s.land({ leg: 'BTC', state: 'readable', bucket: 'b3', updatedAt: at })).toEqual({ changed: true, sinceBucket: 'b3' })
    // 恢复后再断一次是**新的一段**，桶再次前进（occurrence 语义）。
    expect(s.land({ leg: 'BTC', state: 'gap', bucket: 'b4', updatedAt: at })).toEqual({ changed: true, sinceBucket: 'b4' })
  })

  it('treats a changed reason as a new stretch: gap → failed advances the bucket', () => {
    // 两种「读不到」不是同一种：读者一个等交易恢复、一个去查源。原因变了就是新的一段。
    const s = store()
    s.land({ leg: 'BTC', state: 'gap', reason: 'no-trade', bucket: 'b1', updatedAt: at })
    expect(s.land({ leg: 'BTC', state: 'gap', reason: 'read-failed', bucket: 'b2', updatedAt: at }))
      .toEqual({ changed: true, sinceBucket: 'b2' })
    expect(s.listLanded().get('BTC')?.reason).toBe('read-failed')
    // 同一对（状态 + 原因）再写一拍，桶仍不前进。
    expect(s.land({ leg: 'BTC', state: 'gap', reason: 'read-failed', bucket: 'b3', updatedAt: at }).changed).toBe(false)
  })

  it('keeps legs apart', () => {
    const s = store()
    s.land({ leg: 'BTC', state: 'gap', bucket: 'b1', updatedAt: at })
    s.land({ leg: 'ETH', state: 'readable', bucket: 'b2', updatedAt: at })
    expect(s.listLanded().get('BTC')?.state).toBe('gap')
    expect(s.listLanded().get('ETH')?.state).toBe('readable')
  })
})
