import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import type { MarketCalendarDayNote } from '@capabilities/event-watch/browser'
import calendarPortalText from '../economic-calendar/calendarPortalText.json'
import { holidayCellName, holidayCellWord, holidayCopyBase, holidayDayMarker, holidayDayTypeKey, holidayMarkersOffCopy, holidayUnreadableMarker, type HolidayCellWord, type HolidayDayMarker } from './holidayDayMarker'

/** 把切前产品文案表日历切片按 DOTTED 键解析（与产品 `resolveProductTextKey` 同语义）。 */
const resolveProductTextKey = (
  language: 'zh-CN' | 'en-US',
  key: string,
  params?: Readonly<Record<string, string | number>>
): string => {
  const prefix = 'pages.intelligence.portal.calendar.'
  if (!key.startsWith(prefix)) return ''
  let node: unknown = calendarPortalText[language]
  for (const part of key.slice(prefix.length).split('.')) {
    if (node === null || typeof node !== 'object') return ''
    node = (node as Record<string, unknown>)[part]
  }
  if (typeof node !== 'string' || node === '') return ''
  if (params === undefined) return node
  return node.replace(/\{(\w+)\}/gu, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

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
      'The New York Stock Exchange opens late that day (exchange local time). Crypto exchanges run 24/7.'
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
      '美国联邦假日：Martin Luther King Jr. Day。纽约证券交易所当天延后开市（交易所当地时间）。加密交易所 24/7 照常。'
    )
    expect(noteParagraph(marker!, 'en-US')).toBe(
      'US federal holiday: Martin Luther King Jr. Day. The New York Stock Exchange opens late that day (exchange local time). Crypto exchanges run 24/7.'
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
  const exchangeSentences = [key('note.marketOpen'), key('note.earlyClose'), key('note.lateOpen'),
    key('note.closedNamed'), key('note.earlyCloseNamed'), key('note.lateOpenNamed')]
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
    })],
    ['closure + holiday without name', note({
      holiday: { scope: 'USA', name: '  ', key: 'k' },
      closed: { exchange: 'XNYS', dayType: 'full' }
    })],
    ['closure + exchange name only', note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Good Friday', key: 'k' }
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
    calendarPortalText[language].holiday.cell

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
    const main = calendarPortalText['zh-CN'].holiday
    expect(main.closed.startsWith(cell('zh-CN').closed), 'closed').toBe(true)
    expect(main.holidayOpen.startsWith(cell('zh-CN').holidayOpen), 'holidayOpen').toBe(true)
    expect(main.lateOpen.startsWith(cell('zh-CN').lateOpen), 'lateOpen').toBe(true)
    expect(main.earlyCloseAt.startsWith(cell('zh-CN').earlyClose), 'earlyClose').toBe(true)
  })

  it('each word resolves in both languages', () => {
    for (const word of CELL_KEYS) expectLocalized([key(`cell.${word}`)])
  })
})

/**
 * 「联邦名字缺席时，交易所自己的名字顶上」这组（Chief 2026-11-26，界面结论 §3.8）。
 *
 * 起因：4-03 耶稣受难日、11-27/12-24 半日市，名字只有**交易所那一路**有；联邦表里没有这一天
 * （或给了个空名字），于是读者只看到「休市（假日）」——那天的名字其实拿得到。
 *
 * 三条硬口径：
 * 1. **只判有没有，不比对字符串**：7-03 联邦叫 `Independence Day`、交易所叫
 *    `Independence Day (observed)`，一比对就得写「去后缀再比」这种猜测规则。
 * 2. 名字 = 联邦名 trim 非空 ? 联邦名 : 交易所名；两个都没有才退回不带名字的句子。
 * 3. 名字**替掉 `{dayType}`**（不是并排写两个）：主句与月格四词一个字不改，名字只进 ⓘ。
 */
describe('联邦名字缺席时，交易所给的名字顶上那一句', () => {
  const NAMED = ['note.closedNamed', 'note.earlyCloseNamed', 'note.lateOpenNamed'] as const
  const cellCopy = (language: (typeof LOCALIZED)[number]) =>
    calendarPortalText[language].holiday.cell
  const exchangeNamed = (name: string) => ({ exchange: 'XNYS' as const, name, key: 'k' })

  /** 4-03 耶稣受难日：联邦表里没有这一天，名字只有交易所这一路有。 */
  const goodFriday = note({
    closed: { exchange: 'XNYS', dayType: 'full' }, exchangeHoliday: exchangeNamed('Good Friday')
  })

  it('a closure with only an exchange name says the name, never the day-type word', () => {
    const marker = holidayDayMarker(goodFriday)!
    expect(marker.mainKey).toBe(key('closed'))
    expect(marker.noteSegments).toEqual([{ key: key('note.closedNamed'), params: { name: 'Good Friday' } }])
    // 名字**替掉** `{dayType}`：这一句里不该再有闭集词的位置，也就不该再交一把 dayType 键。
    expect(marker.noteDayTypeKey).toBeUndefined()
    const zh = noteParagraph(marker, 'zh-CN')
    expect(zh).toBe('纽约证券交易所因 Good Friday 休市。加密交易所 24/7 照常。')
    expect(zh, '不许再写「（假日）」').not.toContain('（假日）')
    expect(zh, '左括号后必须紧跟名字').not.toContain('（）')
    expect(noteParagraph(marker, 'en-US')).toBe(
      'The New York Stock Exchange is closed for Good Friday. Crypto exchanges run 24/7.'
    )
    expect(zh, '占位必须被填掉').not.toContain('{')
    expectLocalized(usedKeys(marker))
  })

  it('a half day with an exchange name says the name and the time, and explains the clock once', () => {
    const marker = holidayDayMarker(note({
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
      exchangeHoliday: exchangeNamed('Day after Thanksgiving')
    }))!
    expect(marker.mainKey).toBe(key('earlyCloseAt'))
    expect(marker.mainParams).toEqual({ time: '13:00' })
    // 一句说全：名字与钟点在同一句里，所以「交易所当地时间」只出现一次。
    expect(marker.noteSegments).toEqual([{
      key: key('note.earlyCloseNamed'), params: { time: '13:00', name: 'Day after Thanksgiving' }
    }])
    const zh = noteParagraph(marker, 'zh-CN')
    expect(zh).toBe('交易时段因 Day after Thanksgiving 缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。')
    expect(zh).toContain('13:00')
    expect(zh.split('交易所当地时间')).toHaveLength(2)
    const en = noteParagraph(marker, 'en-US')
    expect(en).toContain('Day after Thanksgiving')
    expect(en).toContain('13:00')
    expect(en.split('exchange local time')).toHaveLength(2)
    expectLocalized(usedKeys(marker))
  })

  it('the same shape holds for Christmas Eve', () => {
    const marker = holidayDayMarker(note({
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00', dayType: 'early_close' },
      exchangeHoliday: exchangeNamed('Christmas Eve')
    }))!
    expect(marker.noteSegments?.[0]?.key).toBe(key('note.earlyCloseNamed'))
    expect(noteParagraph(marker, 'zh-CN')).toContain('Christmas Eve')
  })

  it('a delayed open with an exchange name says the name too', () => {
    const marker = holidayDayMarker(note({
      lateOpen: { exchange: 'XNYS', openLocal: '10:00' }, exchangeHoliday: exchangeNamed('Day after Thanksgiving')
    }))!
    expect(marker.mainKey).toBe(key('lateOpenAt'))
    expect(marker.noteSegments).toEqual([{
      key: key('note.lateOpenNamed'), params: { name: 'Day after Thanksgiving' }
    }])
    const zh = noteParagraph(marker, 'zh-CN')
    expect(zh).toBe('纽约证券交易所当天因 Day after Thanksgiving 延后开市（交易所当地时间）。加密交易所 24/7 照常。')
    expect(zh.split('交易所当地时间')).toHaveLength(2)
    expectLocalized(usedKeys(marker))
  })

  /**
   * 联邦名在的日子**一个字不改**，走原来的 `merged`：名字只出现一次、也不印交易所那一路的
   * `(observed)`——7-03 就是联邦 `Independence Day` 与交易所 `Independence Day (observed)` 并存。
   */
  it('keeps merged when the federal name exists, and never prints the exchange "(observed)" form', () => {
    const marker = holidayDayMarker(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      holiday: { scope: 'USA', name: 'Independence Day', key: 'independence_day' },
      exchangeHoliday: exchangeNamed('Independence Day (observed)')
    }))!
    expect(marker.mainKey).toBe(key('closed'))
    expect(marker.noteSegments).toEqual([{ key: key('note.merged'), params: { name: 'Independence Day' } }])
    expect(marker.noteDayTypeKey).toBe(key('dayType.holiday'))
    for (const language of LOCALIZED) {
      const paragraph = noteParagraph(marker, language)
      expect(paragraph, language).not.toContain('(observed)')
      // 同一个名字全文只出现一次（并排写两次就是同一个名字说两遍）。
      expect(paragraph.split('Independence Day'), language).toHaveLength(2)
    }
    expect(noteParagraph(marker, 'zh-CN')).toBe('美国联邦假日：Independence Day。纽约证券交易所休市（假日）。')
  })

  it('a federal name wins over an exchange name even when they differ in wording', () => {
    const marker = holidayDayMarker(note({
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00' },
      holiday: { scope: 'USA', name: 'Christmas Day', key: 'christmas_day' },
      exchangeHoliday: exchangeNamed('Christmas Eve')
    }))!
    // 联邦优先：ⓘ 仍是「假日句 + 交易所句」两段，交易所那一句里不带名字。
    expect(marker.noteSegments?.map((segment) => segment.key)).toEqual([key('note.holiday'), key('note.earlyClose')])
    expect(noteParagraph(marker, 'zh-CN')).toContain('Christmas Day')
    expect(noteParagraph(marker, 'zh-CN')).not.toContain('Christmas Eve')
  })

  /**
   * 名字置空串、再置全空白：**退回不带名字的句子**。空串走到文案里就是「休市（）」，
   * 全空白会印出一对只有空格的括号——两者都是半个句子。
   */
  it('falls back to the name-less sentences when the name is empty or only whitespace', () => {
    for (const name of ['', '   ']) {
      const closedMarker = holidayDayMarker(note({
        closed: { exchange: 'XNYS', dayType: 'full' }, exchangeHoliday: exchangeNamed(name)
      }))!
      expect(closedMarker.noteSegments, JSON.stringify(name))
        .toEqual([{ key: key('note.closed'), params: {} }])
      expect(closedMarker.noteDayTypeKey, JSON.stringify(name)).toBe(key('dayType.holiday'))
      const closedParagraph = noteParagraph(closedMarker, 'zh-CN')
      expect(closedParagraph, JSON.stringify(name)).toBe('纽约证券交易所休市（假日）。加密交易所 24/7 照常。')
      expect(closedParagraph).not.toContain('（）')
      expect(closedParagraph).not.toContain('未知')
      expect(closedParagraph).not.toContain('{')

      const halfDay = holidayDayMarker(note({
        earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }, exchangeHoliday: exchangeNamed(name)
      }))!
      expect(halfDay.noteSegments, JSON.stringify(name))
        .toEqual([{ key: key('note.earlyClose'), params: { time: '13:00' } }])
      expect(noteParagraph(halfDay, 'zh-CN'), JSON.stringify(name))
        .toBe('当天交易时段缩短，13:00 收盘（交易所当地时间）。加密交易所 24/7 照常。')
    }
  })

  it('a named half day without a clock time still prints no ⓘ at all', () => {
    for (const closeLocal of ['', '   ', undefined]) {
      const marker = holidayDayMarker(note({
        earlyClose: { exchange: 'XNYS', closeLocal: closeLocal as string },
        exchangeHoliday: exchangeNamed('Christmas Eve')
      }))!
      // 沿用既有规则：没有钟点就没有要解释的东西，ⓘ 整条不出现——名字也一起不出现，不印半句。
      expect(marker.mainKey, String(closeLocal)).toBe(key('earlyClose'))
      expect(marker.mainParams).toEqual({})
      expect(marker.noteSegments, String(closeLocal)).toBeUndefined()
    }
  })

  /**
   * 联邦假日还在、名字却是空的：现在走 `note.merged` 会印出「美国联邦假日：。」——空冒号。
   * 假日子句降级成 `note.holidayNoName`，交易所那一句照旧，两件事各说各的。
   */
  it('keeps the federal clause but drops the colon when the federal name is empty', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: '   ', key: 'k' },
      closed: { exchange: 'XNYS', dayType: 'full' }
    }))!
    expect(marker.noteSegments?.map((segment) => segment.key))
      .toEqual([key('note.holidayNoName'), key('note.closed')])
    expect(marker.noteDayTypeKey).toBe(key('dayType.holiday'))
    const zh = noteParagraph(marker, 'zh-CN')
    expect(zh).toBe('美国联邦假日。纽约证券交易所休市（假日）。加密交易所 24/7 照常。')
    expect(zh, '不许出现空冒号').not.toContain('：。')
    expect(zh).not.toContain('{')
    expectLocalized(usedKeys(marker))
  })

  it('adds the exchange name on that same day without printing the federal colon', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: '', key: 'k' },
      closed: { exchange: 'XNYS', dayType: 'full' },
      exchangeHoliday: exchangeNamed('Good Friday')
    }))!
    expect(marker.noteSegments?.map((segment) => segment.key))
      .toEqual([key('note.holidayNoName'), key('note.closedNamed')])
    // 带名字的那一句没有 `{dayType}` 占位，就不该再交这把键。
    expect(marker.noteDayTypeKey).toBeUndefined()
    expect(noteParagraph(marker, 'zh-CN'))
      .toBe('美国联邦假日。纽约证券交易所因 Good Friday 休市。加密交易所 24/7 照常。')
    expectLocalized(usedKeys(marker))
  })

  /** 联邦名前后带空格：进句子前就 trim，否则会印出「美国联邦假日： Thanksgiving Day」。 */
  it('trims the federal name before it reaches the sentence', () => {
    const marker = holidayDayMarker(note({
      holiday: { scope: 'USA', name: '  Thanksgiving Day  ', key: 'k' },
      closed: { exchange: 'XNYS', dayType: 'full' }
    }))!
    expect(marker.noteSegments).toEqual([{ key: key('note.merged'), params: { name: 'Thanksgiving Day' } }])
    expect(noteParagraph(marker, 'zh-CN')).toBe('美国联邦假日：Thanksgiving Day。纽约证券交易所休市（假日）。')
  })

  /**
   * 只带交易所名字的一天**撑不起一个标记**：`holidayCellWord` 以前兜底成 `holidayOpen`，
   * 月格会把这天印成「美国联邦假日」——正是「交易所口径不许说成联邦口径」要防的那句。
   */
  it('gives no cell word when the note carries only an exchange name', () => {
    const onlyName = note({ exchangeHoliday: exchangeNamed('Good Friday') })
    expect(holidayDayMarker(onlyName)).toBeUndefined()
    expect(holidayCellWord(onlyName)).toBeUndefined()
  })

  it('leaves the main sentence, the cell word and the four grid words untouched', () => {
    const origins: Array<[string, MarketCalendarDayNote, HolidayCellWord, string]> = [
      ['4-03 Good Friday', goodFriday, 'closed', '美股休市 · 加密照常交易'],
      ['11-27 half day', note({
        earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }, exchangeHoliday: exchangeNamed('Day after Thanksgiving')
      }), 'earlyClose', '美股半日市 · 13:00 收盘'],
      ['12-24 half day', note({
        earlyClose: { exchange: 'XNYS', closeLocal: '13:00' }, exchangeHoliday: exchangeNamed('Christmas Eve')
      }), 'earlyClose', '美股半日市 · 13:00 收盘']
    ]
    for (const [label, dayNote, cellWord, mainSentence] of origins) {
      const marker = holidayDayMarker(dayNote)!
      expect(fill(resolveProductTextKey('zh-CN', marker.mainKey), marker.mainParams), label).toBe(mainSentence)
      expect(holidayCellWord(dayNote), label).toBe(cellWord)
    }
    // 月格四词一字不改（主句的压缩，主体不省、时刻不带）。
    expect(cellCopy('zh-CN')).toEqual({
      closed: '美股休市', earlyClose: '美股半日市', lateOpen: '美股开市延后', holidayOpen: '美国联邦假日'
    })
    expect(cellCopy('en-US')).toEqual({
      closed: 'US closed', earlyClose: 'US half day', lateOpen: 'US late open', holidayOpen: 'US holiday'
    })
  })

  it('ships all three keys in both languages, with {name} left for the renderer', () => {
    for (const suffix of NAMED) {
      for (const language of LOCALIZED) {
        const sentence = resolveProductTextKey(language, key(suffix))
        expect(sentence, `${language} ${suffix}`).not.toBe('')
        expect(sentence, `${language} ${suffix}`).not.toBe(key(suffix))
        // `{name}` 只由渲染器填：文案里恰好一个占位，不拼字、不预置任何具体名字。
        expect(sentence.split('{name}'), `${language} ${suffix}`).toHaveLength(2)
        for (const builtIn of ['Good Friday', 'Thanksgiving', 'Christmas Eve', 'observed']) {
          expect(sentence, `${language} ${suffix}`).not.toContain(builtIn)
        }
      }
    }
    // 名字原样交给渲染器：不 trim 出别的词、不加前缀后缀。
    const marker = holidayDayMarker(goodFriday)!
    expect(marker.noteSegments?.[0]?.params).toEqual({ name: 'Good Friday' })
  })
})

/**
 * 月格顶部那一行的**名字**（用户 2026-11-27 定）：取值只有这一处，不许界面层再判一次。
 *
 * 口径与当日主句同源——联邦名优先、trim 后非空才算、**不比对两个字符串**；
 * 名字原样返回（只 trim，不翻译、不转大小写）；两边都没有就返回 `undefined`，
 * 界面据此整行不渲染（不空行、不占位、不写「未知」）。
 */
describe('月格顶部的名字只有一个取法', () => {
  it('takes the federal name first and never the exchange "(observed)" spelling beside it', () => {
    expect(holidayCellName(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      holiday: { scope: 'USA', name: 'Independence Day', key: 'independence_day' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Independence Day (observed)', key: 'independence_day' }
    }))).toBe('Independence Day')
  })

  it('falls back to the exchange name on a day the federal table does not name', () => {
    expect(holidayCellName(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Good Friday', key: 'good_friday' }
    }))).toBe('Good Friday')
    expect(holidayCellName(note({
      earlyClose: { exchange: 'XNYS', closeLocal: '13:00' },
      exchangeHoliday: { exchange: 'XNYS', name: 'Christmas Eve', key: 'christmas_eve' }
    }))).toBe('Christmas Eve')
  })

  it('prints the source string as it came, only trimmed', () => {
    expect(holidayCellName(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      exchangeHoliday: { exchange: 'XNYS', name: '  Day after Thanksgiving  ', key: 'k' }
    }))).toBe('Day after Thanksgiving')
  })

  it('returns nothing when neither side named the day, or the name is blank', () => {
    expect(holidayCellName(note({ closed: { exchange: 'XNYS', dayType: 'full' } }))).toBeUndefined()
    expect(holidayCellName(note({
      closed: { exchange: 'XNYS', dayType: 'full' },
      holiday: { scope: 'USA', name: '   ', key: 'k' },
      exchangeHoliday: { exchange: 'XNYS', name: ' ', key: 'k' }
    }))).toBeUndefined()
  })
})
