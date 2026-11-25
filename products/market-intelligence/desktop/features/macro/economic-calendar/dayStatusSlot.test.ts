import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { calendarDayNotesViewLevel, calendarDayStatusSlot } from './dayStatusSlot'

const base: MarketCalendarDayNote = {
  day: '2026-11-26', closed: { exchange: 'XNYS', dayType: 'full' },
  holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' }
}
const note = (overrides: Partial<MarketCalendarDayNote> = {}): MarketCalendarDayNote =>
  Object.freeze({ ...base, ...overrides })

describe('a day’s status slot is about the day, not about its event count (界面结论 §2.5)', () => {
  it('draws a marker for a day that has one — the shape it takes carries no events at all', () => {
    // 读入的形状里根本没有事件字段：0 条事件的日子照样能判定、照样画（0 条也画、40 条也画）。
    const slot = calendarDayStatusSlot({ dayNotes: [note()], dayNotesState: 'available' }, '2026-11-26')
    expect(slot).toEqual({ kind: 'marker', note: note() })
  })

  it('has nothing to say on a normal day of a year we can judge', () => {
    expect(calendarDayStatusSlot({ dayNotes: [note()], dayNotesState: 'available' }, '2026-11-25'))
      .toEqual({ kind: 'none' })
    expect(calendarDayStatusSlot({ dayNotesState: 'available' }, '2026-11-25')).toEqual({ kind: 'none' })
  })

  it('leaves a year that was never fetched to the view-level sentence, saying nothing per day', () => {
    // 「整月读不到」与「这天读不到」是两件事：前者由视图级那一句交代，按天再画一遍会被读成后者
    // （Chief 2026-11-26 拍的口径）。所以按天这里一律 `none`。
    expect(calendarDayStatusSlot({ dayNotesState: 'unavailable' }, '2026-11-26')).toEqual({ kind: 'none' })
    // 就算同时带着别的年份的标记，也不能拿它充数。
    expect(calendarDayStatusSlot({ dayNotes: [note({ day: '2025-11-27' })], dayNotesState: 'unavailable' }, '2026-11-26'))
      .toEqual({ kind: 'none' })
  })

  it('names the view-level sentence in one place, so no component compares the state itself', () => {
    // 两个界面把这句话画在哪儿由各自决定，但「哪一种状态该说这句话」只有这一处判据。
    expect(calendarDayNotesViewLevel({ dayNotesState: 'disabled' })).toBe('disabled')
    expect(calendarDayNotesViewLevel({ dayNotesState: 'unavailable' })).toBe('unavailable')
    expect(calendarDayNotesViewLevel({ dayNotesState: 'available' })).toBeUndefined()
    expect(calendarDayNotesViewLevel({})).toBeUndefined()
  })

  it('keeps the reader’s own switch to one view-level line, not a marker every day', () => {
    expect(calendarDayStatusSlot({ dayNotes: [note()], dayNotesState: 'disabled' }, '2026-11-26'))
      .toEqual({ kind: 'none' })
  })

  it('does not guess when the read did not carry the three-state field', () => {
    // 旧写入路径 / 旧快照：缺字段 ≠ 没有休市。
    expect(calendarDayStatusSlot({ dayNotes: [note()] }, '2026-11-26')).toEqual({ kind: 'none' })
    expect(calendarDayStatusSlot({}, '2026-11-26')).toEqual({ kind: 'none' })
  })
})
