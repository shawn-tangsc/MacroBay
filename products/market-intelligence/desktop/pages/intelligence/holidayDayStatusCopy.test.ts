import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../shared/i18n/productText'
import { holidayDayStatusCopy } from './holidayDayStatusCopy'
import { calendarDayStatusSlot } from '../../features/macro/economic-calendar/dayStatusSlot'

/**
 * 日状态槽的渲染文案：**填占位**与**按 `note.join` 连段**这两件事的唯一实现。
 * 键的取舍在 `holidayDayMarker`（日历线），判定在 `calendarDayStatusSlot`；这里只钉这两个动作。
 */
const resolveKey = (key: string): string =>
  resolveFrom(productText['zh-CN'], key)

function resolveFrom(tree: unknown, key: string): string {
  let node = tree
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object') return ''
    node = (node as Record<string, unknown>)[part]
  }
  return typeof node === 'string' ? node : ''
}

const court = (note: MarketCalendarDayNote) =>
  holidayDayStatusCopy(calendarDayStatusSlot({ dayNotes: [note], dayNotesState: 'available' }, '2026-11-13'), resolveKey)

describe('holiday day-status copy', () => {
  it('fills the clock the source gave, and writes no placeholder', () => {
    const copy = court({ day: '2026-11-13', earlyClose: { exchange: 'XNYS', closeLocal: '13:00' } })
    expect(copy?.main).toBe('美股半日市 · 13:00 收盘')
    expect(copy?.help).toBe('当天交易时段缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。')
    expect(`${copy?.main}${copy?.help}`).not.toContain('{')
  })

  it('drops the note with the clock when the source gave no clock, instead of inventing one', () => {
    const copy = court({ day: '2026-11-13', earlyClose: { exchange: 'XNYS', closeLocal: '  ' } })
    expect(copy?.main).toBe('美股半日市 · 加密照常交易')
    // 没有钟点就没有要解释的东西：整条 ⓘ 不出现，也不留 `{time}`。
    expect(copy?.help).toBeUndefined()
  })

  it('joins the two segment sentences with the table’s own joiner, never its own punctuation', () => {
    const copy = court({ day: '2026-11-13', closed: { exchange: 'XNYS', dayType: 'full' }, holiday: { scope: 'USA', name: '感恩节', key: 'thanksgiving' } })
    // 主句仍只有一条（休市），假日名进 ⓘ；「假日」这个词来自闭集词表，不是源里的码。
    expect(copy?.main).toBe('美股休市 · 加密照常交易')
    expect(copy?.help).toContain('纽约证券交易所休市（假日）')
    expect(copy?.help).not.toContain('{')
  })

  it('draws nothing for none and for a reader-turned-off source', () => {
    expect(holidayDayStatusCopy({ kind: 'none' }, resolveKey)).toBeUndefined()
    expect(holidayDayStatusCopy(
      calendarDayStatusSlot({ dayNotes: [{ day: '2026-11-13', closed: { exchange: 'XNYS' } }], dayNotesState: 'disabled' },
        '2026-11-13'), resolveKey)).toBeUndefined()
  })

  it('says the table is unreadable on a day we cannot judge', () => {
    const copy = holidayDayStatusCopy(calendarDayStatusSlot({ dayNotesState: 'unavailable' }, '2026-11-13'), resolveKey)
    expect(copy?.kind).toBe('unreadable')
    expect(copy?.main).toBe('休市信息暂时读不到')
    expect(copy?.help).toContain('休市表这次没有取到')
  })
})