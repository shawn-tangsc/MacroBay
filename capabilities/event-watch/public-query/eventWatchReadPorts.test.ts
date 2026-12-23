import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  configureEventWatchCalendarCommands,
  configureEventWatchReadPorts,
  eventWatchReadPorts
} from './eventWatchReadPorts'

/**
 * event-watch 公开读口（manifest `readPorts`）：日历月读口与官方 feeds 投影都从同一对象导出，
 * 未接线时回 unavailable，不把「没接线」说成「本月没有」。
 */
describe('event-watch 公开读口', () => {
  afterEach(() => {
    configureEventWatchReadPorts(undefined)
    configureEventWatchCalendarCommands(undefined)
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

  it('发布级读口未绑定回 unavailable；绑定后原样转发、解绑复原', async () => {
    const result = { state: 'available', asOf: '2026-12-22T00:00:00.000Z', from: '2026-12-22T00:00:00.000Z',
      to: '2026-12-24T00:00:00.000Z', releases: [] } as const
    await expect(eventWatchReadPorts.queryMacroReleases({ from: '2026-12-22T00:00:00.000Z', to: '2026-12-24T00:00:00.000Z', asOf: '2026-12-22T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    const read = vi.fn(async () => result)
    configureEventWatchReadPorts({ macroReleaseRead: read })
    await expect(eventWatchReadPorts.queryMacroReleases({ from: '2026-12-22T00:00:00.000Z', to: '2026-12-24T00:00:00.000Z', asOf: '2026-12-22T00:00:00.000Z' }))
      .resolves.toBe(result)
    expect(read).toHaveBeenCalledTimes(1)
    configureEventWatchReadPorts(undefined)
    await expect(eventWatchReadPorts.queryMacroReleases({}))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
  })

  it('新鲜度、休市日与日历补跑命令都经同一读口晚绑定', async () => {
    await expect(eventWatchReadPorts.queryMarketCalendarFreshness())
      .resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    expect(eventWatchReadPorts.readUsEquityTradingDayClosures([2026])).toBeUndefined()
    await expect(eventWatchReadPorts.calendarCommands.refreshNow({ timeoutMs: 100 }))
      .resolves.toEqual({ state: 'failed', failureCode: 'host-hook-missing' })
    const refreshNow = vi.fn(async () => ({ state: 'unchanged' as const }))
    configureEventWatchCalendarCommands({ refreshNow })
    await expect(eventWatchReadPorts.calendarCommands.refreshNow({ timeoutMs: 100 }))
      .resolves.toEqual({ state: 'unchanged' })
    expect(refreshNow).toHaveBeenCalledWith({ timeoutMs: 100 })
  })
})
