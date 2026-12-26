import { describe, expect, it } from 'vitest'

import {
  lateMinutesOf,
  marketOpenRecordIdOf,
  verdictExpiresAtOf,
  verdictStatusOf
} from './verdictRecord'

describe('判断记录派生（唯一一处）', () => {
  it('recordId / slotKey 按 UTC 日与 08:00 档固定', () => {
    expect(marketOpenRecordIdOf('2026-12-26')).toBe('zodiac-rooster:open08:2026-12-26')
  })

  it('到期从实际发布时刻起算：24h / 7d / 30d', () => {
    const publishedAt = '2026-12-26T00:05:00.000Z'
    expect(verdictExpiresAtOf(publishedAt, '24h')).toBe('2026-12-27T00:05:00.000Z')
    expect(verdictExpiresAtOf(publishedAt, '7d')).toBe('2027-01-02T00:05:00.000Z')
    expect(verdictExpiresAtOf(publishedAt, '30d')).toBe('2027-01-25T00:05:00.000Z')
  })

  it('迟到分钟 floor 且不满 1 分钟为 0；已失效优先于已到期', () => {
    expect(lateMinutesOf('2026-12-26T00:00:30.000Z', '2026-12-26T00:00:00.000Z')).toBe(0)
    expect(lateMinutesOf('2026-12-26T00:07:59.000Z', '2026-12-26T00:00:00.000Z')).toBe(7)
    expect(lateMinutesOf('2026-12-26T00:00:00.000Z', '2026-12-26T00:00:00.000Z')).toBe(0)
    const expiresAt = '2026-12-27T00:00:00.000Z'
    expect(verdictStatusOf({ expiresAt, invalidated: false, now: '2026-12-26T12:00:00.000Z' })).toBe('pending-review')
    expect(verdictStatusOf({ expiresAt, invalidated: false, now: '2026-12-27T00:00:00.000Z' })).toBe('expired')
    expect(verdictStatusOf({ expiresAt, invalidated: true, now: '2026-12-28T00:00:00.000Z' })).toBe('invalidated')
  })
})
