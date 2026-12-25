import { describe, expect, it } from 'vitest'

import type { MarketCalendarOptionsExpiry } from '@capabilities/event-watch/browser'
import { optionsExpiryDayCopy } from './optionsExpiryDayCopy'

const leg = { notionalUsd: 100, callShare: 0.5, putShare: 0.5 }
const seriesRow = (period: string) => ({
  period, scheduledAt: '2026-12-18T08:00:00.000Z', state: 'available' as const,
  notionalUsd: 100, callShare: 0.5, putShare: 0.5, btc: leg, eth: leg
})

function entry(periods: readonly string[]): MarketCalendarOptionsExpiry {
  return {
    day: '2026-12-18',
    state: 'available',
    snapshotAt: '2026-12-18T07:00:00.000Z',
    btc: leg,
    eth: leg,
    totalNotionalUsd: periods.length * 100,
    series: periods.map(seriesRow)
  }
}

const resolveKey = (key: string): string => key

describe('期权到期 · 重要到期日固定解读', () => {
  it('同日多档取最高档：季 > 月 > 周 > 日', () => {
    const copy = optionsExpiryDayCopy(entry(['day', 'week', 'month', 'quarter']), resolveKey, (x) => x)
    expect(copy.impact?.tier).toBe('quarterly')
    expect(copy.impact?.title).toContain('optionsExpiry.impact.title')
    expect(copy.impact?.line).toContain('optionsExpiry.impact.quarterly')
    expect(copy.impact?.caveat).toContain('optionsExpiry.impact.caveat')
  })

  it('月/周到期取各自档位', () => {
    expect(optionsExpiryDayCopy(entry(['week', 'month']), resolveKey, (x) => x).impact?.tier).toBe('monthly')
    expect(optionsExpiryDayCopy(entry(['week']), resolveKey, (x) => x).impact?.tier).toBe('weekly')
  })

  it('只有每日到期或没有档位时不出重要到期解读', () => {
    expect(optionsExpiryDayCopy(entry(['day']), resolveKey, (x) => x).impact).toBeUndefined()
    expect(optionsExpiryDayCopy({ day: '2026-12-18', state: 'not-collected' }, resolveKey, (x) => x).impact).toBeUndefined()
  })
})
