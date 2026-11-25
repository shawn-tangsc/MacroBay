import { describe, expect, it } from 'vitest'

import { readTradingDayClosures } from './dailyBriefingTradingDayClosures'

const closures = { closed: new Set(['2026-11-26']), earlyClose: new Map([['2026-11-27', '13:00']]) }

describe('trading day closures reader (R47 §6.1)', () => {
  it('asks for both years a window can touch, once each', () => {
    const asked: number[][] = []
    const read = (years: readonly number[]) => { asked.push([...years]); return closures }
    expect(readTradingDayClosures(read, '2027-01-01T00:00:00.000Z', '2026-12-31T00:00:00.000Z')).toBe(closures)
    expect(asked).toEqual([[2027, 2026]])
    expect(readTradingDayClosures(read, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBe(closures)
    expect(asked[1]).toEqual([2026])
  })

  it('answers "no table" when the port is unwired or throws — the caller falls back to the rules', () => {
    expect(readTradingDayClosures(undefined, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBeUndefined()
    expect(readTradingDayClosures(() => { throw new Error('db locked') }, '2026-11-27T19:00:00.000Z', '2026-11-26T19:00:00.000Z')).toBeUndefined()
  })
})
