import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { productText } from '../../../shared/i18n/productText'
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
  // `{dayType}` 由 `noteDayTypeKey` 那个**闭集词键**填——渲染处就是这么做的，测试也照这一层来。
  const dayType = marker.noteDayTypeKey === undefined ? undefined : resolveProductTextKey(language, marker.noteDayTypeKey)
  return (marker.noteSegments ?? [])
    .map((segment) => fill(resolveProductTextKey(language, segment.key), {
      ...(dayType === undefined ? {} : { dayType }), ...segment.params
    }))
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
    expect(noteParagraph(marker!, 'zh-CN')).toBe('美国联邦假日：Thanksgiving Day。纽约证券交易所休市（假日）。')
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Thanksgiving Day. The New York Stock Exchange is closed (holiday).'
    )
    expectLocalized(usedKeys(marker))
  })

  it('a holiday keeps the exchange open — it must never say the market is closed', () => {
    const marker = holidayDayMarker(note({ holiday: { scope: 'USA', name: 'Columbus Day', key: 'columbus_day' } }))
    expect(marker?.mainKey).toBe(key('holidayOpen'))
    // 拼法固定：假日子句在前、交易所那句在后，中间是 `note.join`（句号，不是写死的标点）。
    expect(marker?.noteSegments).toEqual([
      { key: key('note.holiday'), params: { name: 'Columbus Day' } },
      { key: key('note.marketOpen'), params: {} }
    ])
    expect(marker?.noteJoinKey).toBe(key('note.join'))
    expect(marker?.mainKey).not.toBe(key('closed'))
    expect(marker?.noteSegments?.map((segment) => segment.key)).not.toContain(key('note.closed'))
    expect(noteParagraph(marker!, 'zh-CN')).toBe('美国联邦假日：Columbus Day。纽约证券交易所照常开市。')
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Columbus Day. The New York Stock Exchange trades normally.'
    )
    expectLocalized(usedKeys(marker))
  })

  it('a holiday without a usable name keeps the fact with its own clause, never "unknown holiday"', () => {
    const marker = holidayDayMarker(note({ holiday: { scope: 'USA', name: '   ', key: 'columbus_day' } }))
    expect(marker?.mainKey).toBe(key('holidayOpen'))
    // 名字读不到：用不带 `{name}` 的中性子句顶替，不写「未知假日」，也不降级成「休市」。
    expect(marker?.noteSegments).toEqual([
      { key: key('note.holidayNoName'), params: {} },
      { key: key('note.marketOpen'), params: {} }
    ])
    expect(noteParagraph(marker!, 'zh-CN')).toBe('美国联邦假日。纽约证券交易所照常开市。')
    expect(noteParagraph(marker!, 'en-US')).toBe('US federal holiday. The New York Stock Exchange trades normally.')
    expect(noteParagraph(marker!, 'zh-CN')).not.toContain('未知')
    expect(noteParagraph(marker!, 'zh-CN')).not.toContain('休市')
    expectLocalized(usedKeys(marker))
  })

  it('a half day is not a closure: it keeps its own sentence and the source time', () => {
    const marker = holidayDayMarker(note({ earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' } }))
    expect(marker?.mainKey).toBe(key('earlyCloseAt'))
    expect(marker?.mainParams).toEqual({ time: '13:00' })
    // 没有假日 → ⓘ 只有交易所那一句；同一句话只存一个键，没有「独占段」副本。
    expect(marker?.noteSegments).toEqual([{ key: key('note.earlyClose'), params: { time: '13:00' } }])
    expect(noteParagraph(marker!, 'zh-CN')).toBe('当天交易时段缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。')
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'The session is shortened and closes at 13:00 (exchange local time). Crypto exchanges run 24/7.'
    )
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
      '美国联邦假日：Christmas Day。当天交易时段缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。'
    )
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Christmas Day. The session is shortened and closes at 13:00 (exchange local time). Crypto exchanges run 24/7.'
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
    // 没有假日 → ⓘ 只有交易所那一句；没有时刻 → 整条 ⓘ 不出现（见「源没给时刻」那组）。
    expect(withTime?.noteSegments).toEqual([{ key: key('note.lateOpen'), params: {} }])
    expect(withoutTime?.noteSegments).toBeUndefined()
    expect(noteParagraph(withTime!, 'en-US')).toBe(
      'The New York Stock Exchange opens late that day (exchange local time). Crypto runs 24/7.'
    )
    expectLocalized(usedKeys(withTime))
  })

  it('a holiday with a delayed open keeps the holiday name in front of the exchange sentence', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: 'Martin Luther King Jr. Day', key: 'mlk_day' },
      lateOpen: { exchange: 'XNYS', openLocal: '10:00' }
    }))
    expect(marker?.noteSegments?.map((segment) => segment.key)).toEqual([key('note.holiday'), key('note.lateOpen')])
    expect(noteParagraph(marker!, 'zh-CN')).toBe(
      '美国联邦假日：Martin Luther King Jr. Day。纽约证券交易所当天延后开市（交易所当地时间）。加密 24/7 照常。'
    )
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Martin Luther King Jr. Day. The New York Stock Exchange opens late that day (exchange local time). Crypto runs 24/7.'
    )
    expectLocalized(usedKeys(marker))
  })
})

describe('源没给时刻就不出时刻、整条 ⓘ 不出现，也不许补默认值', () => {
  it('a half day without a close time uses the timeless sentence and prints no ⓘ', () => {
    const marker = holidayDayMarker(note({
      earlyClose: { exchange: 'XNYS', closeLocal: undefined as unknown as string }
    }))
    expect(marker?.mainKey).toBe(key('earlyClose'))
    expect(marker?.mainParams).toEqual({})
    // 没有钟点就没有要解释的东西：ⓘ 整条不出现（不是「印一句空的」）。
    expect(marker?.noteSegments).toBeUndefined()
    expect(marker?.noteJoinKey).toBeUndefined()
    // 不带时刻的句子没有 `{time}` 占位，填不填都是空的——绝不许出现 `{time}` 或一个编出来的时刻。
    for (const language of LOCALIZED) {
      expect(resolveProductTextKey(language, marker!.mainKey)).not.toContain('{time}')
    }
    expectLocalized(usedKeys(marker))
  })

  it('an empty-string close time is the same thing as a missing one', () => {
    // 空串曾经一路走进 `{time}`：主句印成「美股半日市 ·  收盘」，ⓘ 印成「…， 收盘（交易所当地时间）」。
    const marker = holidayDayMarker(note({ earlyClose: { exchange: 'XNYS', closeLocal: '' } }))
    expect(marker?.mainKey).toBe(key('earlyClose'))
    expect(marker?.mainParams).toEqual({})
    expect(marker?.noteSegments).toBeUndefined()
    for (const language of LOCALIZED) {
      expect(noteParagraph(marker!, language)).toBe('')
      expect(fill(resolveProductTextKey(language, marker!.mainKey), marker!.mainParams), language).not.toMatch(/\s{2}/u)
    }
  })

  it('a holiday on a timeless half day loses its name too — better nothing than half a sentence', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: 'Christmas Day', key: 'christmas_day' },
      earlyClose: { exchange: 'XNYS', closeLocal: '' }
    }))
    expect(marker?.mainKey).toBe(key('earlyClose'))
    expect(marker?.noteSegments).toBeUndefined()
  })

  it('a delayed open without a time prints no ⓘ either', () => {
    for (const openLocal of [undefined, '', '   ']) {
      const marker = holidayDayMarker(note({ lateOpen: { exchange: 'XNYS', openLocal: openLocal as string } }))
      expect(marker?.mainKey, String(openLocal)).toBe(key('lateOpen'))
      expect(marker?.noteSegments, String(openLocal)).toBeUndefined()
      expect(marker?.mainParams).toEqual({})
    }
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

describe('假日子句是中性的，连接符是句号', () => {
  const neutralKeys = [key('note.holiday'), key('note.holidayNoName')]
  const exchangeSentences = [key('note.marketOpen'), key('note.earlyClose'), key('note.lateOpen')]
  /** 一天里能拼出来的全部组合：句号拼法下每一段都是自己起句的完整句。 */
  const composed: Array<[string, MarketCalendarDayNote]> = [
    ['holiday only', note({ holiday: { scope: 'USA', name: 'Columbus Day', key: 'k' } })],
    ['holiday without name', note({ holiday: { scope: 'USA', name: '', key: 'k' } })],
    ['holiday + half day', note({
      holiday: { scope: 'USA', name: 'Christmas Day', key: 'k' },
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }
    })],
    ['holiday + late open', note({
      holiday: { scope: 'USA', name: 'MLK Day', key: 'k' },
      lateOpen: { exchange: 'XNYS', openLocal: '10:00' }
    })],
    ['closure + holiday', note({
      holiday: { scope: 'USA', name: 'Thanksgiving Day', key: 'k' },
      closed: { exchange: 'XNYS', dayType: 'full' }
    })]
  ]

  it('never puts open / closed / as-usual wording into a holiday clause', () => {
    // 原 `note.holidayOpen` 把「假日」和「照常开市」写进一句，半日市那天就是假话。
    // 带名字与不带名字两个子句都要中性：开不开只由交易所那句说。
    const banned = ['开市', '休市', '照常', 'open', 'closed', 'normal']
    for (const neutral of neutralKeys) {
      for (const language of LOCALIZED) {
        const sentence = resolveProductTextKey(language, neutral)
        for (const word of banned) {
          expect(sentence.toLowerCase(), `${language} ${neutral} ${word}`).not.toContain(word.toLowerCase())
        }
        // 结尾没有标点：它是一个子句，标点由 `note.join` 和交易所句自己带。
        expect(sentence).not.toMatch(/[。．.；;：:]$/u)
      }
    }
  })

  it('the no-name clause carries no {name} placeholder and no colon', () => {
    for (const language of LOCALIZED) {
      const sentence = resolveProductTextKey(language, key('note.holidayNoName'))
      expect(sentence).not.toContain('{name}')
      expect(sentence).not.toContain('：')
      expect(sentence).not.toContain(':')
    }
  })

  it('the three exchange sentences start capitalised in English', () => {
    // 句号拼法下它们每一句都自己起句，所以一律大写开头；小写就是错。
    for (const sentenceKey of exchangeSentences) {
      const sentence = resolveProductTextKey('en-US', sentenceKey)
      expect(sentence.charAt(0), sentenceKey).toBe(sentence.charAt(0).toUpperCase())
      expect(sentence.charAt(0), sentenceKey).not.toBe(sentence.charAt(0).toLowerCase())
    }
  })

  it('the joiner is a full stop in both languages', () => {
    expect(resolveProductTextKey('zh-CN', key('note.join'))).toBe('。')
    expect(resolveProductTextKey('en-US', key('note.join'))).toBe('. ')
    expectLocalized([...neutralKeys, ...exchangeSentences, key('note.join')])
  })

  it('no composed ⓘ ever contains a semicolon joiner', () => {
    // 挡的是「有人把分号接回去」：分号会逼出大小写副本，正是 v7 作废的那套。
    for (const [label, dayNote] of composed) {
      const marker = holidayDayMarker(dayNote)!
      for (const language of LOCALIZED) {
        const paragraph = noteParagraph(marker, language)
        expect(paragraph, `${label} ${language}`).not.toContain('；')
        expect(paragraph, `${label} ${language}`).not.toContain('; ')
        // 每段自己以句号收尾：不许出现「。；」这种拼接残迹。
        expect(paragraph, `${label} ${language}`).not.toMatch(/[。．.；;]\s*[；;]/u)
      }
    }
  })

  it('merged is one sentence per clause, joined by a full stop', () => {
    const merged = (language: (typeof LOCALIZED)[number]): string =>
      fill(resolveProductTextKey(language, key('note.merged')), { name: 'Thanksgiving Day', dayType: '假日' })
    expect(merged('zh-CN')).toContain('。纽约证券交易所休市')
    expect(merged('en-US')).toContain('. The New York Stock Exchange is closed')
    for (const language of LOCALIZED) {
      expect(resolveProductTextKey(language, key('note.merged'))).not.toContain('；')
      expect(resolveProductTextKey(language, key('note.merged'))).not.toContain('; ')
    }
  })

  it('nothing capitalises at render time — the copy table is the only source of the sentence', () => {
    // 不许用 `toUpperCase()` 或拼首字母补大小写（那会造出第二份只差一个字母的句子）。
    const source = readFileSync(new URL('./holidayDayMarker.ts', import.meta.url), 'utf8')
    expect(source).not.toMatch(/toUpperCase|toLocaleUpperCase/u)
  })
})

/**
 * 月格短词（定稿表 v7）：主句的压缩——主体不省、时刻不带；没有 `cell.unreadable`。
 * 挡的是「退回光秃秃的『休市 / 半日市 / 延后开市 / 假日』」（界面设计早期那版，已作废）。
 */
describe('月格短词是主句的压缩，且必须带主体', () => {
  const CELL_KEYS = ['closed', 'earlyClose', 'lateOpen', 'holidayOpen'] as const
  const cell = (language: (typeof LOCALIZED)[number]) =>
    productText[language].pages.intelligence.portal.calendar.holiday.cell

  it('holds exactly four words — there is no cell.unreadable', () => {
    // 整年表拉不到时月格一个词都不铺，由视图一级的 `unreadable` 交代；别为它建键。
    for (const language of LOCALIZED) {
      expect(Object.keys(cell(language)).sort(), language).toEqual([...CELL_KEYS].sort())
    }
  })

  it('every word names its subject, because the grid has no room for the crypto tail', () => {
    // 月格里写不下「加密照常交易」；光秃秃的「休市」会被加密读者读成全都停了。
    for (const word of CELL_KEYS) {
      expect(cell('zh-CN')[word], `zh ${word}`).toMatch(/^(美股|美国联邦)/u)
      expect(cell('en-US')[word], `en ${word}`).toMatch(/^US /u)
    }
  })

  it('the half-day word carries no time', () => {
    for (const language of LOCALIZED) {
      const word = cell(language).earlyClose
      expect(word, language).not.toContain('{time}')
      expect(word, language).not.toMatch(/\d{1,2}:\d{2}/u)
    }
  })

  it('Chinese words are the first clause of their main sentence, not a new phrase', () => {
    const main = productText['zh-CN'].pages.intelligence.portal.calendar.holiday
    expect(main.closed.startsWith(cell('zh-CN').closed), 'closed').toBe(true)
    expect(main.holidayOpen.startsWith(cell('zh-CN').holidayOpen), 'holidayOpen').toBe(true)
    expect(main.lateOpen.startsWith(cell('zh-CN').lateOpen), 'lateOpen').toBe(true)
    expect(main.earlyCloseAt.startsWith(cell('zh-CN').earlyClose), 'earlyClose').toBe(true)
  })

  it('each word resolves in both languages', () => {
    for (const word of CELL_KEYS) expectLocalized([key(`cell.${word}`)])
  })
})
