import { afterEach, describe, expect, it, vi } from 'vitest'

import { configureEventWatchReadPorts, eventWatchReadPorts } from './eventWatchReadPorts'

/**
 * event-watch 公开读口（manifest `readPorts`）：日历月读口与官方 feeds 投影都从同一对象导出，
 * 未接线时回 unavailable，不把「没接线」说成「本月没有」。
 */
describe('event-watch 公开读口', () => {
  afterEach(() => {
    configureEventWatchReadPorts(undefined)
  })

  it('未绑定时日历月读口回 unavailable，官方 feeds 投影口仍在', () => {
    expect(eventWatchReadPorts.queryMarketCalendarMonth({ month: '2026-12' }))
      .toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    expect(eventWatchReadPorts.calendarOfficialFeeds.officialSourceIds).toBeTypeOf('function')
  })

  it('绑定后原样转发，解绑回到 unavailable', () => {
    const page = { state: 'available', asOf: '2026-12-01T00:00:00.000Z', events: [] } as never
    const queryMonth = vi.fn(() => page)
    configureEventWatchReadPorts({ marketCalendarQuery: { queryMonth } })
    expect(eventWatchReadPorts.queryMarketCalendarMonth({ month: '2026-12' })).toBe(page)
    expect(queryMonth).toHaveBeenCalledWith({ month: '2026-12' })
    configureEventWatchReadPorts(undefined)
    expect(eventWatchReadPorts.queryMarketCalendarMonth({ month: '2026-12' }))
      .toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
  })
})
