import { describe, expect, it } from 'vitest'

import { isMarketCalendarEvent, isMarketCalendarPage, marketCalendarPublicPolicy }
  from './marketCalendarQueryContracts'

/**
 * **页面出口必须认事件类型上已有的字段**（2026-11-30 回归）：适配器给同一条发布发过多次的行带
 * `releaseCount` / `releaseDates`，而出口白名单没列它们，`marketExact` 判假 → 整页「读不到」，
 * 而行级用例全绿（那一层不跑页面校验）。这条用例钉住「带这两个字段的事件合法、形状不对的不合法」。
 */
const event = (extra: Readonly<Record<string, unknown>> = {}) => ({
  eventKey: '2bb66a16-e747-4da3-b28c-7dc1b67b0420', observationKey: 'obs-1', title: '营建支出',
  countryCode: 'US', eventType: 'economic-indicator' as const, scheduledAt: '2026-11-02T15:00:00.000Z',
  consensus: null, providerPrevious: null, providerActual: null, source: 'unspecified' as const,
  sourceObservedAt: '2026-11-30T04:52:34.645Z', coverage: 'observed-unverified' as const,
  timePrecision: 'minute' as const, releaseStatus: 'published' as const, rowKind: 'release' as const,
  ...extra
})

describe('页面出口认得 releaseCount 与 releaseDates', () => {
  it('accepts an event that repeats a release, and rejects a malformed shape', () => {
    expect(isMarketCalendarEvent(event({ releaseCount: 2, releaseDates: ['2026-10-01', '2026-11-02'] }))).toBe(true)
    // 形状不对仍不收：次数必须是 >1 的整数，日期必须是 YYYY-MM-DD。
    expect(isMarketCalendarEvent(event({ releaseCount: 1 }))).toBe(false)
    expect(isMarketCalendarEvent(event({ releaseDates: ['2026-10-01T00:00:00Z'] }))).toBe(false)
  })

  it('lets a whole page through once those fields are legal', () => {
    const query = { month: '2026-11', locale: 'zh' as const, asOf: '2026-12-01T00:00:00.000Z' }
    const page = {
      state: 'available' as const, month: '2026-11', locale: 'zh', asOf: query.asOf,
      events: [event({ releaseCount: 2, releaseDates: ['2026-10-01', '2026-11-02'] })],
      sources: marketCalendarPublicPolicy.kinds.map((eventType) => ({ eventType, status: 'success' as const, sourceObservedAt: '2026-11-30T04:52:34.645Z' }))
    }
    expect(isMarketCalendarPage(page, query)).toBe(true)
  })
})
