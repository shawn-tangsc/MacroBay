import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { resolveProductTextKey } from '../../../shared/i18n/productTextKey'
import {
  holidayCopyBase,
  holidayDayMarker,
  holidayDayTypeKey,
  holidayMarkersOffCopy,
  holidayUnreadableMarker,
  type HolidayDayMarker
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

/** 标记用到的每一个键：主句、ⓘ 每段、连接符、`{dayType}`。 */
function usedKeys(marker: HolidayDayMarker | undefined): string[] {
  if (marker === undefined) return []
  return [
    marker.mainKey,
    marker.noteJoinKey,
    marker.noteDayTypeKey,
    ...(marker.noteSegments ?? []).map((segment) => segment.key)
  ].filter((candidate): candidate is string => candidate !== undefined)
}

function fill(sentence: string, params: Readonly<Record<string, string>> = {}): string {
  return Object.entries(params).reduce((out, [name, value]) => out.replaceAll(`{${name}}`, value), sentence)
}

/**
 * 读者看到的那一段 ⓘ：各段按顺序解析，**段间用 `note.join` 那一句连接**。
 * 这一层正是「组件不许硬编码标点」的判据——标点只能来自文案表。
 */
function noteParagraph(marker: HolidayDayMarker, language: 'zh-CN' | 'en-US'): string {
  const join = marker.noteJoinKey === undefined ? '' : resolveProductTextKey(language, marker.noteJoinKey)
  return (marker.noteSegments ?? [])
    .map((segment) => fill(resolveProductTextKey(language, segment.key), segment.params))
    .join(join)
}

describe('一天一条主句，优先级不可换', () => {
  it('a closure wins over a federal holiday and moves the name into the note', () => {
    const marker = holidayDayMarker(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'thanksgiving_day' }
    }))
    expect(marker?.mainKey).toBe(key('closed'))
    expect(marker?.noteSegments).toEqual([{ key: key('note.merged'), params: { name: 'Thanksgiving Day' } }])
    // 一天一条主句：不许出现第二条（例如把假日的主句也带出来）。
    expect(marker?.mainParams).toEqual({})
    expectLocalized(usedKeys(marker))
  })

  it('a holiday keeps the exchange open — it must never say the market is closed', () => {
    const marker = holidayDayMarker(note({ holiday: { scope: 'USA', name: 'Columbus Day', key: 'columbus_day' } }))
    expect(marker?.mainKey).toBe(key('holidayOpen'))
    // 拼法固定：假日子句在前、交易所那句在后，中间是 `note.join`（不是写死的标点）。
    expect(marker?.noteSegments).toEqual([
      { key: key('note.holiday'), params: { name: 'Columbus Day' } },
      { key: key('note.marketOpen'), params: {} }
    ])
    expect(marker?.noteJoinKey).toBe(key('note.join'))
    expect(marker?.mainKey).not.toBe(key('closed'))
    expect(marker?.noteSegments?.map((segment) => segment.key)).not.toContain(key('note.closed'))
    expect(noteParagraph(marker!, 'zh-CN')).toBe('美国联邦假日：Columbus Day；纽约证券交易所照常开市。')
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Columbus Day; The New York Stock Exchange trades normally.'
    )
    expectLocalized(usedKeys(marker))
  })

  it('a holiday without a usable name keeps the exchange sentence, never "unknown holiday"', () => {
    const marker = holidayDayMarker(note({ holiday: { scope: 'USA', name: '   ', key: 'columbus_day' } }))
    expect(marker?.mainKey).toBe(key('holidayOpen'))
    // 名字读不到：只留交易所那一句，不写「未知假日」，也不降级成「休市」。
    expect(marker?.noteSegments).toEqual([{ key: key('note.marketOpen'), params: {} }])
    expect(noteParagraph(marker!, 'zh-CN')).toBe('纽约证券交易所照常开市。')
    expect(noteParagraph(marker!, 'zh-CN')).not.toContain('未知')
    expect(noteParagraph(marker!, 'zh-CN')).not.toContain('休市')
    expectLocalized(usedKeys(marker))
  })

  it('a half day is not a closure: it keeps its own sentence and the source time', () => {
    const marker = holidayDayMarker(note({ earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' } }))
    expect(marker?.mainKey).toBe(key('earlyCloseAt'))
    expect(marker?.mainParams).toEqual({ time: '13:00' })
    expect(marker?.noteSegments).toEqual([{ key: key('note.earlyClose'), params: { time: '13:00' } }])
    expectLocalized(usedKeys(marker))
  })

  it('a holiday that is also a half day says both: the holiday first, the shortened session second', () => {
    // 这一条挡的就是原 `note.holidayOpen` 的假话：半日市那天不能写「照常开市」。
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: 'Christmas Day', key: 'christmas_day' },
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' }
    }))
    expect(marker?.mainKey).toBe(key('earlyCloseAt'))
    expect(marker?.noteSegments?.map((segment) => segment.key)).toEqual([
      key('note.holiday'), key('note.earlyClose')
    ])
    expect(noteParagraph(marker!, 'zh-CN')).toBe(
      '美国联邦假日：Christmas Day；当天交易时段缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。'
    )
    expect(noteParagraph(marker!, 'zh-CN')).not.toContain('照常开市')
    expectLocalized(usedKeys(marker))
  })

  it('a delayed open says so, with the source time only when the source gave one', () => {
    const withTime = holidayDayMarker(note({ lateOpen: { exchange: 'XNYS', openLocal: '10:00' } }))
    expect(withTime?.mainKey).toBe(key('lateOpenAt'))
    expect(withTime?.mainParams).toEqual({ time: '10:00' })
    const withoutTime = holidayDayMarker(note({ lateOpen: { exchange: 'XNYS' } }))
    expect(withoutTime?.mainKey).toBe(key('lateOpen'))
    expect(withoutTime?.mainParams).toEqual({})
    expectLocalized(usedKeys(withTime))
    expectLocalized(usedKeys(withoutTime))
  })

  it('a holiday with a delayed open keeps the holiday name in front of the exchange sentence', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: 'Martin Luther King Jr. Day', key: 'mlk_day' },
      lateOpen: { exchange: 'XNYS', openLocal: '10:00' }
    }))
    expect(marker?.noteSegments?.map((segment) => segment.key)).toEqual([key('note.holiday'), key('note.lateOpen')])
    expect(noteParagraph(marker!, 'zh-CN')).toBe(
      '美国联邦假日：Martin Luther King Jr. Day；纽约证券交易所当天延后开市（交易所当地时间）。加密 24/7 照常。'
    )
    expectLocalized(usedKeys(marker))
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
    expectLocalized(usedKeys(marker))
  })

  it('a closure with an unknown day_type never prints the code', () => {
    const marker = holidayDayMarker(note({ closed: { exchange: 'XNYS', dayType: 'emergency' } }))
    expect(marker?.noteDayTypeKey).toBe(key('dayType.generic'))
    expect(marker?.noteDayTypeKey).not.toBe('emergency')
    expect(holidayDayTypeKey('full')).toBe(key('dayType.holiday'))
    expect(holidayDayTypeKey(undefined)).toBe(key('dayType.generic'))
    expect(holidayDayTypeKey('early_close')).toBe(key('dayType.generic'))
    expectLocalized(usedKeys(marker))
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
    expect(marker.noteSegments).toEqual([{ key: key('note.unreadable'), params: {} }])
    expectLocalized(usedKeys(marker))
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

describe('假日子句是中性的：开不开只由交易所句说', () => {
  const neutral = key('note.holiday')
  const exchangeSentences = [key('note.marketOpen'), key('note.earlyClose'), key('note.lateOpen')]

  it('never puts open / closed / as-usual wording into the holiday clause', () => {
    // 原 `note.holidayOpen` 把「假日」和「照常开市」写进一句，半日市那天就是假话。
    const banned = ['开市', '休市', '照常', 'open', 'closed', 'normal']
    for (const language of LOCALIZED) {
      const sentence = resolveProductTextKey(language, neutral)
      for (const word of banned) {
        expect(sentence.toLowerCase(), `${language} ${word}`).not.toContain(word.toLowerCase())
      }
      // 结尾没有标点：它是一个子句，标点由 `note.join` 和交易所句自己带。
      expect(sentence).not.toMatch(/[。．.；;]$/u)
    }
  })

  it('the joiner is its own key in both languages, not a hardcoded mark in a component', () => {
    expect(resolveProductTextKey('zh-CN', key('note.join'))).toBe('；')
    expect(resolveProductTextKey('en-US', key('note.join'))).toBe('; ')
    expectLocalized([neutral, ...exchangeSentences])
  })
})
