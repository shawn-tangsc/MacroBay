import { describe, expect, it } from 'vitest'

import type { UtcDayCloseDeps } from '../cross-asset/closesAtUtcDay'
import { createBtcDayCloseReader } from './btcDayCloseReader'

/**
 * 注入给情绪卡的搬运函数（用户/Chief 2026-12-13）。
 *
 * 只验三件事：日界归 `closeAtUtcDay`（不在这里自算）、读不到给 `undefined`（由卡侧落 empty/unavailable）、
 * store 还没建好时给 `undefined` 而不是抛 ReferenceError。
 */
const HOUR = 3_600_000

function storeWith(close: string, barOpenMs: number): UtcDayCloseDeps {
  return {
    queryAt: ({ fromMs, toMs }) => barOpenMs >= fromMs && barOpenMs < toMs
      ? [{ barOpenMs, barEndMs: barOpenMs + 5 * 60_000, close }]
      : []
  }
}

describe('createBtcDayCloseReader', () => {
  it('hands back the day close the cross-asset reader found, unchanged', () => {
    const start = Date.parse('2026-12-10T23:55:00.000Z')
    const read = createBtcDayCloseReader(() => storeWith('46903.5', start))
    expect(read('2026-12-10', Date.parse('2026-12-13T12:00:00.000Z'))).toEqual({
      value: 46903.5, observedAt: new Date(start + 5 * 60_000).toISOString()
    })
  })

  it('returns undefined when the day has no close — it never substitutes a neighbour bar', () => {
    const read = createBtcDayCloseReader(() => storeWith('46903.5', Date.parse('2026-12-09T10:00:00.000Z')))
    expect(read('2026-12-10', Date.parse('2026-12-13T12:00:00.000Z'))).toBeUndefined()
  })

  it('returns undefined before the store exists instead of throwing during wiring', () => {
    const read = createBtcDayCloseReader(() => undefined)
    expect(read('2026-12-10', Date.parse('2026-12-13T12:00:00.000Z'))).toBeUndefined()
  })

  it('takes the as-of of each call, so a later query can read a later close', () => {
    const day = '2026-12-10'
    const read = createBtcDayCloseReader(() => storeWith('46903.5', Date.parse('2026-12-10T23:55:00.000Z')))
    // 同一天里两个截止时刻：23:55 那根已经收线 → 读得到；把它之前的时刻当 asOf（上界压在锚点前）→ 读不到。
    expect(read(day, Date.parse('2026-12-11T00:00:00.000Z'))).toBeDefined()
    expect(read(day, Date.parse('2026-12-10T23:54:00.000Z'))).toBeUndefined()
  })
})
