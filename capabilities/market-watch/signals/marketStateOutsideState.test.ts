import { describe, expect, it } from 'vitest'

import {
  MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY,
  MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY,
  createMarketStateOutsideStateStore,
  readOutsideState,
  type MarketStateOutsideStateNoteStore
} from './marketStateOutsideState'

describe('市场状态状态机持久键与读回', () => {
  it('两个状态机的持久键逐字稳定，互不覆盖', () => {
    expect(MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY).toBe('market-state.sharp-move.exceeded')
    expect(MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY).toBe('market-state.range-break.outside')
    expect(MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY).not.toBe(MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY)
  })

  it('readOutsideState 只认正好上一拍：缺记录/桶不一致/缺 outside/坏 JSON 都当没有历史', () => {
    const previous = '2026-12-21T00:00:00.000Z'
    expect(readOutsideState(undefined, previous)).toEqual({})
    expect(readOutsideState(JSON.stringify({ bucket: previous, outside: { btc: true } }), previous)).toEqual({ btc: true })
    expect(readOutsideState(JSON.stringify({ bucket: '2026-12-20T23:55:00.000Z', outside: { btc: true } }), previous)).toEqual({})
    expect(readOutsideState(JSON.stringify({ bucket: previous }), previous)).toEqual({})
    expect(readOutsideState('{not-json', previous)).toEqual({})
  })

  it('store 读写同一键同一拍可读回，换成另一拍或另一个键就是空', () => {
    const notes = new Map<string, string>()
    const store: MarketStateOutsideStateNoteStore = {
      readNote: key => notes.get(key),
      note: (key, value) => { notes.set(key, value) }
    }
    const sharpMove = createMarketStateOutsideStateStore<'btc' | 'eth'>(store, MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY)
    const rangeBreak = createMarketStateOutsideStateStore<'btc' | 'eth'>(store, MARKET_STATE_RANGE_BREAK_OUTSIDE_KEY)
    const bucket = '2026-12-21T00:00:00.000Z'

    expect(sharpMove.readPrevious({ previousTickBucketStart: bucket })).toEqual({})
    sharpMove.write({ tickBucketStart: bucket, outside: { btc: true } })
    expect(notes.get(MARKET_STATE_SHARP_MOVE_EXCEEDED_KEY)).toBe(JSON.stringify({ bucket, outside: { btc: true } }))
    expect(sharpMove.readPrevious({ previousTickBucketStart: bucket })).toEqual({ btc: true })
    expect(sharpMove.readPrevious({ previousTickBucketStart: '2026-12-21T00:05:00.000Z' })).toEqual({})
    // 两个状态机各用各的键：写一个不会让另一个读到。
    expect(rangeBreak.readPrevious({ previousTickBucketStart: bucket })).toEqual({})
    rangeBreak.write({ tickBucketStart: bucket, outside: { eth: true } })
    expect(sharpMove.readPrevious({ previousTickBucketStart: bucket })).toEqual({ btc: true })
    expect(rangeBreak.readPrevious({ previousTickBucketStart: bucket })).toEqual({ eth: true })
  })
})
