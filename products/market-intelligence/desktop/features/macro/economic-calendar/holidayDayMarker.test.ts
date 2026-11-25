import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import {
  holidayCopyBase,
  holidayDayMarker,
  holidayDayTypeKey,
  holidayMarkersOffCopy,
  holidayUnreadableMarker
} from './holidayDayMarker'

const base = '2026-11-26'
const note = (overrides: Partial<MarketCalendarDayNote> = {}): MarketCalendarDayNote => ({
  day: base, ...overrides
})
const key = (suffix: string): string => `${holidayCopyBase}.${suffix}`
const LOCALIZED = ['zh-CN', 'en-US'] as const

/** 每条键都必须在两套文案表里解析出非空句子（键名不许念给读者，也不许落空）。 */
function expectLocalized(keys: readonly (string | undefined)[]): void {
  for (const candidate of keys) {
    if (candidate === undefined) continue
    for (const language of LOCALIZED) {
      expect(resolveProductTextKey(language, candidate), `${language} ${candidate}`).not.toBe('')
      expect(resolveProductTextKey(language, candidate)).not.toBe(candidate)
    }
  }
}

describe('一天一条主句，优先级不可换', () => {
  it('a closure wins over a federal holiday and moves the name into the note', () => {
    const marker = holidayDayMarker(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' }
    }))
    expect(marker?.mainKey).toBe(key('closed'))
    expect(marker?.noteKey).toBe(key('note.merged'))
    expect(marker?.noteParams).toEqual({ name: 'Thanksgiving Day' })
    // 一天一条主句：不许出现第二条（例如把假日的主句也带出来）。
    expect(marker?.mainParams).toEqual({})
    expectLocalized([marker?.mainKey, marker?.noteKey, marker?.noteDayTypeKey])
  })

  it('a holiday keeps the exchange open — it must never say the market is closed', () => {
    const marker = holidayDayMarker(note({ holiday: { scope: 'USA', name: 'Columbus Day', key: 'columbus_day' } }))
    expect(marker?.mainKey).toBe(key('holidayOpen'))
    expect(marker?.noteKey).toBe(key('note.holidayOpen'))
    expect(marker?.noteParams).toEqual({ name: 'Columbus Day' })
    expect(marker?.mainKey).not.toBe(key('closed'))
    expect(marker?.noteKey).not.toBe(key('note.closed'))
    expectLocalized([marker?.mainKey, marker?.noteKey])
  })

  it('a half day is not a closure: it keeps its own sentence and the source time', () => {
    const marker = holidayDayMarker(note({ earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' } }))
    expect(marker?.mainKey).toBe(key('earlyCloseAt'))
    expect(marker?.mainParams).toEqual({ time: '13:00' })
    expect(marker?.noteKey).toBe(key('note.earlyClose'))
    expectLocalized([marker?.mainKey, marker?.noteKey])
  })

  it('a delayed open says so, with the source time only when the source gave one', () => {
    const withTime = holidayDayMarker(note({ lateOpen: { exchange: 'XNYS', openLocal: '10:00' } }))
    expect(withTime?.mainKey).toBe(key('lateOpenAt'))
    expect(withTime?.mainParams).toEqual({ time: '10:00' })
    const withoutTime = holidayDayMarker(note({ lateOpen: { exchange: 'XNYS' } }))
    expect(withoutTime?.mainKey).toBe(key('lateOpen'))
    expect(withoutTime?.mainParams).toEqual({})
    expectLocalized([withTime?.mainKey, withTime?.noteKey, withoutTime?.mainKey, withoutTime?.noteKey])
  })
})

describe('源没给时刻就不出时刻，也不许补默认值', () => {
  it('a half day without a close time uses the timeless sentence with empty params', () => {
    const marker = holidayDayMarker(note({
      earlyClose: { exchange: 'XNYS', closeLocal: undefined as unknown as string }
    }))
    expect(marker?.mainKey).toBe(key('earlyClose'))
    expect(marker?.mainParams).toEqual({})
    // 不带时刻的句子没有 `{time}` 占位，填不填都是空的——绝不许出现 `{time}` 或一个编出来的时刻。
    for (const language of LOCALIZED) {
      expect(resolveProductTextKey(language, marker!.mainKey)).not.toContain('{time}')
    }
    expectLocalized([marker?.mainKey])
  })

  it('a closure with an unknown day_type never prints the code', () => {
    const marker = holidayDayMarker(note({ closed: { exchange: 'XNYS', dayType: 'emergency' } }))
    expect(marker?.noteDayTypeKey).toBe(key('dayType.generic'))
    expect(marker?.noteDayTypeKey).not.toBe('emergency')
    expect(holidayDayTypeKey('full')).toBe(key('dayType.holiday'))
    expect(holidayDayTypeKey(undefined)).toBe(key('dayType.generic'))
    expect(holidayDayTypeKey('early_close')).toBe(key('dayType.generic'))
    expectLocalized([marker?.noteKey, marker?.noteDayTypeKey])
  })

  it('a day with no marker produces nothing at all', () => {
    expect(holidayDayMarker(undefined)).toBeUndefined()
    expect(holidayDayMarker(note())).toBeUndefined()
  })
})

describe('读不到与源被关掉是两件事，且都不按天画', () => {
  it('unreadable is a per-day sentence, not the "closed" or "open" one', () => {
    const marker = holidayUnreadableMarker()
    expect(marker.mainKey).toBe(key('unreadable'))
    expect(marker.mainKey).not.toBe(key('closed'))
    expect(marker.noteKey).toBe(key('note.unreadable'))
    expectLocalized([marker.mainKey, marker.noteKey])
  })

  it('markers-off is one view-level sentence, so it cannot be mistaken for a day marker', () => {
    const off = holidayMarkersOffCopy()
    expect(off.labelKey).toBe(key('markersOff'))
    expect(off.noteKey).toBe(key('markersOffNote'))
    // 它不是日标记：没有主句、没有 `{dayType}`，渲染处一天刷一条才是错。
    expect(off).not.toHaveProperty('mainKey')
    expectLocalized([off.labelKey, off.noteKey])
  })
})
