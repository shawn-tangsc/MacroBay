import { describe, expect, it } from 'vitest'

import { buildCalendarDayTypeBroadcast, calendarDayTypeDedupeKey, type CalendarDayTypeItem } from './calendarDayTypeBroadcast'

/**
 * 日期类播报（用户 2026-12-03 23:3x）：市场结构日 + 节假日 + 期权重要到期，
 * **一天一条、并成一句、前一晚 20:00 说「明天（12-06）：…」**（标题只放徽记后，日期落在正文）。
 */
const day = '2026-12-18'
const item = (zh: string, en = zh): CalendarDayTypeItem =>
  ({ kind: 'market-structure', label: { 'zh-CN': zh, 'en-US': en } })

describe('日期类播报：同一天并成一条', () => {
  it('四巫日 + 期权重要到期 + 半日市 → 一条，三项都在', () => {
    const result = buildCalendarDayTypeBroadcast({
      day,
      marketStructure: [item('四巫日'), item('指数季度调整生效')],
      optionExpiry: { state: 'listed', label: { 'zh-CN': '期权到期', 'en-US': 'Options expiry' } },
      closures: { state: 'available', closed: null, earlyClose: { name: '圣诞夜' } }
    })
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    // 一条，不是三条。
    expect(result.rendered['zh-CN']).toBe('明天（12-18）：四巫日、指数季度调整生效、期权到期、半日市（圣诞夜）')
    expect(result.rendered['zh-CN'].split('、').length).toBeGreaterThan(1)
    expect(result.dedupeKey).toBe(calendarDayTypeDedupeKey(day))
  })

  it('明天没有这三类 → none（不是发一条空话）', () => {
    expect(buildCalendarDayTypeBroadcast({
      day, marketStructure: [], optionExpiry: { state: 'not-listed' },
      closures: { state: 'available', closed: null, earlyClose: null }
    })).toEqual({ state: 'none', day })
  })

  it('期权到期没过头道门槛 → 不播（未达当月最大或占比 <10% 由那边判）', () => {
    const result = buildCalendarDayTypeBroadcast({
      day, marketStructure: [], optionExpiry: { state: 'not-listed' },
      closures: { state: 'available', closed: null, earlyClose: null }
    })
    expect(result.state).toBe('none')
  })
})

describe('日期类播报：读不到 ≠ 没有', () => {
  it('节假日源读不到 → 不发，带具名原因，绝不写成「明天没有」', () => {
    const result = buildCalendarDayTypeBroadcast({
      day, marketStructure: [], closures: { state: 'unavailable', reason: 'table-missing' }
    })
    expect(result).toEqual({ state: 'unavailable', day, reason: 'closures-unreadable' })
  })

  it('期权分母读不到 → 同样不发（不等于「不重要」）', () => {
    const result = buildCalendarDayTypeBroadcast({
      day, optionExpiry: { state: 'unavailable', reason: 'total-notional-missing' },
      closures: { state: 'available', closed: null, earlyClose: null }
    })
    expect(result).toEqual({ state: 'unavailable', day, reason: 'option-expiry-unreadable' })
  })

  it('市场结构日整天休市：仍然说「休市」，不因为顺延吞掉这一句', () => {
    const result = buildCalendarDayTypeBroadcast({
      day: '2026-12-25', marketStructure: [],
      closures: { state: 'available', closed: { name: '圣诞节' }, earlyClose: null }
    })
    expect(result.state).toBe('send')
    if (result.state !== 'send') return
    expect(result.rendered['zh-CN']).toBe('明天（12-25）：休市（圣诞节）')
  })
})
