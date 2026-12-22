import { describe, expect, it } from 'vitest'

import { marketOpenSessionSlotChangeHash } from './sessionSlotSignificance'

/**
 * 盘口定时档去重键：`session-slot:<slot>:<UTC 日>`。
 * 同一天同场次一个键；跨 UTC 日或换场次必须变；不跟随机器/读者时区。
 */
describe('marketOpenSessionSlotChangeHash', () => {
  it('keys one slot per UTC day', () => {
    expect(marketOpenSessionSlotChangeHash('asia', '2026-12-20T00:09:00.000Z'))
      .toBe('session-slot:asia:2026-12-20')
    // 同一天里靠后的时刻仍是同一场开盘的去重键。
    expect(marketOpenSessionSlotChangeHash('asia', '2026-12-20T23:59:59.000Z'))
      .toBe('session-slot:asia:2026-12-20')
  })

  it('changes across a UTC day boundary and across slots', () => {
    expect(marketOpenSessionSlotChangeHash('asia', '2026-12-21T00:00:00.000Z'))
      .toBe('session-slot:asia:2026-12-21')
    expect(marketOpenSessionSlotChangeHash('europe', '2026-12-20T00:09:00.000Z'))
      .toBe('session-slot:europe:2026-12-20')
    expect(marketOpenSessionSlotChangeHash('us', '2026-12-20T00:09:00.000Z'))
      .toBe('session-slot:us:2026-12-20')
  })

  it('keeps the trailing empty day for an unparsable instant instead of inventing one', () => {
    expect(marketOpenSessionSlotChangeHash('asia', 'not-a-time')).toBe('session-slot:asia:')
  })
})
