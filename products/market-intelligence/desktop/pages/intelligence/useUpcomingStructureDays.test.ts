import { describe, expect, it } from 'vitest'

import { marketStructureEventCodes, monthsCovering, upcomingStructureDays } from './useUpcomingStructureDays'

/**
 * 近 30 天仓位变化期的**取数**那半：只认五个结构事件码、只看未来 30 天、名字从名表那一对取。
 * 读口本身（`useUpcomingStructureDays`）只是把它接到页面的月读上，没有额外判据。
 */
it('only recognises the five structure codes, never the options-expiry code', () => {
  expect([...marketStructureEventCodes].sort()).toEqual([
    'evt.index-rebalance-annual',
    'evt.index-rebalance-mid-quarter',
    'evt.index-reconstitution-annual',
    'evt.quad-witching'
  ].concat(['evt.index-rebalance-quarterly']).sort())
  // 月度期权到期有自己的那一组（环上另说），这里一条都不认。
  expect(marketStructureEventCodes.has('evt.options-expiry')).toBe(false)
})

describe('picking the structure days out of a month read', () => {
  const events = [
    { scheduledAt: '2026-12-18T00:00:00.000Z', eventNameKey: 'evt.quad-witching', title: '四巫日' },
    { scheduledAt: '2026-12-25T00:00:00.000Z', eventNameKey: 'evt.options-expiry', title: '月度期权到期' },
    { scheduledAt: '2026-11-20T00:00:00.000Z', eventNameKey: 'evt.index-rebalance-annual', title: '纳指年度重排' },
    { scheduledAt: '2027-03-19T00:00:00.000Z', eventNameKey: 'evt.quad-witching', title: '四巫日' }
  ]

  it('keeps today..day 30, drops the past and the far side', () => {
    const days = upcomingStructureDays({ today: '2026-11-24', locale: 'zh-CN', events })
    // 12-18 在窗内；11-20 已过去；2027-03-19 太远。
    expect(days.map((day) => day.day)).toEqual(['2026-12-18'])
    expect(days[0]).toMatchObject({ daysUntil: 24, name: '四巫日' })
  })

  it('keeps the day-30 boundary and drops day 31', () => {
    const boundary = upcomingStructureDays({ today: '2026-12-01', locale: 'zh-CN', events: [
      { scheduledAt: '2026-12-31T00:00:00.000Z', eventNameKey: 'evt.quad-witching', title: '四巫日' }
    ] })
    expect(boundary.map((day) => day.daysUntil)).toEqual([30])
    // 11-30 起算，12-31 是第 31 天：窗外的日期一条都不进来。
    const outside = upcomingStructureDays({ today: '2026-11-30', locale: 'zh-CN', events: [
      { scheduledAt: '2026-12-31T00:00:00.000Z', eventNameKey: 'evt.quad-witching', title: '四巫日' }
    ] })
    expect(outside).toEqual([])
  })

  it('takes the English name from the same table when the locale is English', () => {
    const [day] = upcomingStructureDays({ today: '2026-12-01', locale: 'en-US', events })
    expect(day?.name).not.toBe('四巫日')
    expect(day?.name.length ?? 0).toBeGreaterThan(0)
  })

  it('reads only the months the 30-day window touches', () => {
    expect(monthsCovering('2026-12-20', 30)).toEqual(['2026-12', '2027-01'])
    // 1 月底 + 30 天会跨到第三个月：不许写死「本月 + 下月」。
    expect(monthsCovering('2027-01-31', 30)).toEqual(['2027-01', '2027-02', '2027-03'])
  })
})
