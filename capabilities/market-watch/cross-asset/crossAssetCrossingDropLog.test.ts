import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  CROSSING_DROP_MARKER, logCrossingDropOnce, resetCrossingDropLogForTests, type DroppedCrossing
} from '@capabilities/market-watch/browser'

const drop = (overrides: Partial<DroppedCrossing> = {}): DroppedCrossing => ({
  a: 'btc', b: 'dxy', at: '2026-12-13T20:20:00.000Z', reason: 'gap-too-small', ...overrides
})

beforeEach(() => { resetCrossingDropLogForTests() })

describe('换人被丢弃的日志：同一格同一原因只记一次', () => {
  it('logs one line for the same drop no matter how many snapshot polls see it', () => {
    // 22:55 那条的实况：每秒一轮查询，每轮同样三条丢弃，两分钟写了 285 行。
    const log = vi.fn()
    for (let poll = 0; poll < 120; poll += 1) logCrossingDropOnce(log, drop())
    expect(log).toHaveBeenCalledTimes(1)
    expect(log).toHaveBeenCalledWith(CROSSING_DROP_MARKER, {
      a: 'btc', b: 'dxy', at: '2026-12-13T20:20:00.000Z', reason: 'gap-too-small'
    })
  })

  it('logs a new line when the grid slot or the reason changes', () => {
    const log = vi.fn()
    logCrossingDropOnce(log, drop())
    logCrossingDropOnce(log, drop({ at: '2026-12-14T02:40:00.000Z' }))
    logCrossingDropOnce(log, drop({ reason: 'unconfirmed' }))
    expect(log).toHaveBeenCalledTimes(3)
  })

  it('keeps ignoring reverted crossings, and stays quiet without a log outlet', () => {
    const log = vi.fn()
    logCrossingDropOnce(log, drop({ reason: 'reverted' }))
    expect(log).not.toHaveBeenCalled()
    logCrossingDropOnce(undefined, drop())
    expect(log).not.toHaveBeenCalled()
  })
})
