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
      { day: '2026-11-26', closed: { exchange: 'XNYS', dayType: 'full' } },
      { day: '2026-11-27', earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' } },
      { day: '2026-11-30', lateOpen: { exchange: 'XNYS', openLocal: '10:00', dayType: 'late_open' } }
    ])
  })

  it('keeps one marker per day: a closure wins over a half day, and neither is drawn twice', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-27', noteKind: 'early-close', closeLocal: '13:00', dayType: 'early_close' }),
      note({ day: '2026-11-27' })
    ], '2026-11')
    expect(projected.notes).toEqual([{ day: '2026-11-27', closed: { exchange: 'XNYS', dayType: 'full' } }])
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

  it('a country row with an exchange kind is a broken row, not a marker', () => {
    const projected = calendarDayNotesToPageNotes([
      note({ day: '2026-11-26', scopeKind: 'country', scopeCode: 'USA', noteKind: 'closed' }),
      note({ day: '2026-11-25', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'holiday', status: undefined })
    ], '2026-11')
    expect(projected.notes).toEqual([])
    expect(projected.dropped).toBe(2)
  })
})
