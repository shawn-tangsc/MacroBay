import { describe, expect, it } from 'vitest'

import type { CalendarDayNote } from './calendarDayNotesModel'
import { calendarDayNotesToPageNotes } from './calendarDayNotesProjection'

const observedAt = '2026-11-25T11:05:00.000Z'
const note = (overrides: Partial<CalendarDayNote> = {}): CalendarDayNote => Object.freeze({
  day: '2026-11-26', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'closed',
  holidayKey: 'day_after_thanksgiving', holidayName: 'Thanksgiving Day', dayType: 'full',
  status: 'confirmed', observedAt, ...overrides
})

describe('day notes → page markers', () => {
  it('maps the four kinds onto the contract fields', () => {
    const projected = calendarDayNotesToPageNotes([
      note(),
      note({ day: '2026-11-27', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00', holidayKey: 'day_after_thanksgiving' }),
      note({ day: '2026-11-30', noteKind: 'late-open', dayType: 'late_open', openLocal: '10:00' }),
      note({ day: '2026-11-12', scopeKind: 'country', scopeCode: 'USA', noteKind: 'holiday', dayType: undefined, status: undefined })
    ], '2026-11')
    expect(projected.dropped).toBe(0)
    expect(projected.notes).toEqual([
      { day: '2026-11-12', holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'day_after_thanksgiving' } },
      { day: '2026-11-26', closed: { exchange: 'XNYS', dayType: 'full' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Thanksgiving Day', key: 'day_after_thanksgiving' } },
      { day: '2026-11-27', earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Thanksgiving Day', key: 'day_after_thanksgiving' } },
      { day: '2026-11-30', lateOpen: { exchange: 'XNYS', openLocal: '10:00', dayType: 'late_open' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Thanksgiving Day', key: 'day_after_thanksgiving' } }
    ])
  })

  /**
   * 行序不能改变结果：半日市先到并带名字、全天休市后到且没名字时，休市那天**不许**借半日市的名字。
   * （被顶掉的那一行是「自相矛盾里取了一条」，它的名字不属于赢家。）
   */
  it('never lets a dropped half day lend its name to the closure that won', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-27', noteKind: 'early-close', closeLocal: '13:00', dayType: 'early_close',
        holidayKey: 'day_after_thanksgiving', holidayName: 'Day after Thanksgiving' }),
      note({ day: '2026-11-27', noteKind: 'closed', dayType: 'full', holidayKey: undefined, holidayName: undefined })
    ], '2026-11')
    expect(projected.notes).toEqual([{ day: '2026-11-27', closed: { exchange: 'XNYS', dayType: 'full' } }])
  })

  /**
   * 休市赢过延后开市，和半日市那侧完全对称：两种行序都只留 `closed`、都不借名字、`dropped` 各 1。
   * 只改一侧的话，另一种行序会把延后开市那行的名字印在休市日上（同输入两结果）。
   */
  it('lets a closure win over a delayed open in either row order, without borrowing its name', () => {
    const lateOpenNamed = note({ day: '2026-11-30', noteKind: 'late-open', dayType: 'late_open', openLocal: '10:00',
      holidayKey: 'day_after_thanksgiving', holidayName: 'Day after Thanksgiving' })
    const closedNoName = note({ day: '2026-11-30', noteKind: 'closed', dayType: 'full',
      holidayKey: undefined, holidayName: undefined })
    for (const order of [[lateOpenNamed, closedNoName], [closedNoName, lateOpenNamed]]) {
      const projected = calendarDayNotesToPageNotes(order, '2026-11')
      expect(projected.notes).toEqual([{ day: '2026-11-30', closed: { exchange: 'XNYS', dayType: 'full' } }])
      expect(projected.dropped).toBe(1)
    }
  })

  /**
   * 半日市赢过延后开市：两个都是「调整交易时段」，现实里不会同天；真撞上时取半日市（更早收盘），
   * 延后开市那一行丢弃并计数，名字也不许盖到半日市上（行序里 `late-open` 永远最后到）。
   */
  it('lets a half day win over a delayed open in either row order, keeping its own name', () => {
    const halfDay = note({ day: '2026-11-27', noteKind: 'early-close', closeLocal: '13:00', dayType: 'early_close',
      holidayKey: 'day_after_thanksgiving', holidayName: 'Day after Thanksgiving' })
    const delayedOpen = note({ day: '2026-11-27', noteKind: 'late-open', dayType: 'late_open', openLocal: '10:00',
      holidayKey: 'late_open_key', holidayName: 'Something Else' })
    for (const order of [[halfDay, delayedOpen], [delayedOpen, halfDay]]) {
      const projected = calendarDayNotesToPageNotes(order, '2026-11')
      expect(projected.notes).toEqual([{ day: '2026-11-27',
        earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Day after Thanksgiving', key: 'day_after_thanksgiving' } }])
      expect(projected.dropped).toBe(1)
    }
  })

  it('keeps one marker per day: a closure wins over a half day, and neither is drawn twice', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-27', noteKind: 'early-close', closeLocal: '13:00', dayType: 'early_close' }),
      note({ day: '2026-11-27' })
    ], '2026-11')
    expect(projected.notes).toEqual([{ day: '2026-11-27', closed: { exchange: 'XNYS', dayType: 'full' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Thanksgiving Day', key: 'day_after_thanksgiving' } }])
    // 被丢掉的那一类要能数出来：不是「没有」，是「自相矛盾里取了一条」。
    expect(projected.dropped).toBe(1)
  })

  it('drops provisional rows, other jurisdictions, other months, and a holiday without a name', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ status: 'provisional' }),
      note({ day: '2026-11-27', noteKind: 'early-close', closeLocal: '13:00', status: 'provisional' }),
      note({ day: '2026-11-20', scopeKind: 'exchange', scopeCode: 'XNAS' }),
      note({ day: '2026-11-19', scopeKind: 'country', scopeCode: 'DEU', noteKind: 'holiday', status: undefined, holidayName: 'X', holidayKey: 'x' }),
      note({ day: '2026-12-24', noteKind: 'early-close', closeLocal: '13:00' }),
      note({ day: '2026-11-11', scopeKind: 'country', scopeCode: 'USA', noteKind: 'holiday', status: undefined, holidayName: undefined, holidayKey: 'veterans_day' })
    ], '2026-11')
    expect(projected.notes).toEqual([])
    expect(projected.dropped).toBe(6)
  })

  it('carries the exchange holiday name, so a day with no federal holiday still has one', () => {
    // 4-03 耶稣受难日：联邦表里没有这一天，名字只有交易所这一路有。
    const goodFriday = calendarDayNotesToPageNotes([
      note({ day: '2026-04-03', holidayName: 'Good Friday', holidayKey: 'good_friday' })
    ], '2026-04')
    expect(goodFriday.notes).toEqual([
      { day: '2026-04-03', closed: { exchange: 'XNYS', dayType: 'full' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Good Friday', key: 'good_friday' } }
    ])
    // 半日市同样带名字：11-27 感恩节次日（13:00 收盘）。
    const thanksgivingEve = calendarDayNotesToPageNotes([
      note({ day: '2026-11-27', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00',
        holidayName: 'Day after Thanksgiving', holidayKey: 'day_after_thanksgiving' })
    ], '2026-11')
    expect(thanksgivingEve.notes).toEqual([
      { day: '2026-11-27', earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
        exchangeHoliday: { exchange: 'XNYS', name: 'Day after Thanksgiving', key: 'day_after_thanksgiving' } }
    ])
  })

  it('keeps the federal and the exchange name apart — two fields, never one merged word', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ scopeKind: 'country', scopeCode: 'USA', noteKind: 'holiday', status: undefined,
        holidayName: 'Thanksgiving Day', holidayKey: 'thanksgiving_day' }),
      note({ holidayName: 'Thanksgiving Day', holidayKey: 'thanksgiving_day' })
    ], '2026-11')
    // 同一天两个来源各说一遍：数据层两个字段都留着（谁上屏由渲染处按「联邦优先」判一次），
    // 绝不合成一个 `name` —— 合成之后读者就分不清这个名字是哪个口径给的。
    expect(projected.notes).toEqual([{
      day: '2026-11-26',
      holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Thanksgiving Day', key: 'thanksgiving_day' },
      closed: { exchange: 'XNYS', dayType: 'full' }
    }])
  })

  it('writes no exchange holiday at all when the source gave no name', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-26', holidayName: undefined, holidayKey: undefined })
    ], '2026-11')
    // 缺席，不是 `{ name: '' }`：空名字走到文案里就是「休市（）」。
    expect(projected.notes).toEqual([{ day: '2026-11-26', closed: { exchange: 'XNYS', dayType: 'full' } }])
  })

  it('a country row with an exchange kind is a broken row, not a marker', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-26', scopeKind: 'country', scopeCode: 'USA', noteKind: 'closed' }),
      note({ day: '2026-11-25', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'holiday', status: undefined })
    ], '2026-11')
    expect(projected.notes).toEqual([])
    expect(projected.dropped).toBe(2)
  })
})
