import { describe, expect, it, vi } from 'vitest'

import { marketCalendarPublicPolicy } from '../contracts/marketCalendarQueryContracts'
import { createCalendarReadPort } from './calendarReadPort'

/**
 * 日历读口（从产品 publicQueryService 迁入）：装配前一律 `unavailable`，绑定后原样转发。
 * 判据是「未接线不等于没有」：所有未绑定的入口都必须回 unavailable，不许回空数组。
 */
describe('日历读口', () => {
  it('未绑定时官方日历与市场日历都回答 unavailable，新鲜度也不假报可用', async () => {
    const port = createCalendarReadPort()
    await expect(port.queryMacroEconomicCalendarMonth({ month: '2026-12', asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })
    expect(port.queryMarketCalendarMonth({ month: '2026-12' }))
      .toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
    expect(port.readUsEquityTradingDayClosures([2026])).toBeUndefined()
    await expect(port.queryMarketCalendarFreshness())
      .resolves.toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
  })

  it('绑定后官方月份查询原样转发，解绑回到 unavailable', async () => {
    const page = { state: 'available', asOf: '2026-12-01T00:00:00.000Z', events: [] } as never
    const queryMonth = vi.fn(() => page)
    const port = createCalendarReadPort()
    port.setMacroEconomicCalendarQuery({ queryMonth })
    await expect(port.queryMacroEconomicCalendarMonth({ month: '2026-12', asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toBe(page)
    expect(queryMonth).toHaveBeenCalledWith({ month: '2026-12', asOf: '2026-12-01T00:00:00.000Z' })
    port.setMacroEconomicCalendarQuery(undefined)
    await expect(port.queryMacroEconomicCalendarMonth({ month: '2026-12', asOf: '2026-12-01T00:00:00.000Z' }))
      .resolves.toEqual({ state: 'unavailable', failureCode: 'calendar-query-unavailable' })
  })

  it('市场日历月读、交易日口径与新鲜度都经同一个绑定转发', async () => {
    const month = { state: 'available', asOf: '2026-12-01T00:00:00.000Z', events: [] } as never
    const freshness = {
      state: 'available',
      asOf: '2026-12-01T00:00:00.000Z',
      lastCollectedAt: null,
      sources: marketCalendarPublicPolicy.collectionFeeds.map((descriptorId) => ({ descriptorId, lastCollectedAt: null }))
    } as never
    const closures = { years: [2026], days: [] } as never
    const port = createCalendarReadPort()
    port.setMarketCalendarQuery({
      queryMonth: () => month,
      readCollectionFreshness: async () => freshness,
      readUsEquityTradingDayClosures: () => closures
    })
    expect(port.queryMarketCalendarMonth({ month: '2026-12' })).toBe(month)
    await expect(port.queryMarketCalendarFreshness()).resolves.toBe(freshness)
    expect(port.readUsEquityTradingDayClosures([2026])).toBe(closures)
    port.setMarketCalendarQuery(undefined)
    expect(port.queryMarketCalendarMonth({ month: '2026-12' }))
      .toEqual({ state: 'unavailable', failureCode: 'query-unavailable' })
  })
})
