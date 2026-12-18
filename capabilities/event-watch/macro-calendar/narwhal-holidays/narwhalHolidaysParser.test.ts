import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { parseNarwhalExchangeClosures, parseNarwhalHolidays } from './narwhalHolidaysParser'
import { narwhalExchangeClosuresUrl, narwhalHolidaysUrl } from './narwhalHolidaysPolicy'

const fixture = (name: string): unknown => JSON.parse(
  readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')
)
const observedAt = '2026-11-25T11:05:00.000Z'

describe('federal holidays', () => {
  it('reads the real USA/2026 response as 11 observed federal holidays', () => {
    const parsed = parseNarwhalHolidays(fixture('usa-2026-holidays.json'), { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.result.notes).toHaveLength(11)
    expect(parsed.result.dropped).toBe(0)
    expect(parsed.result.notes.every((note) => note.noteKind === 'holiday')).toBe(true)
    expect(parsed.result.notes.every((note) => note.scopeKind === 'country' && note.scopeCode === 'USA')).toBe(true)
    // 感恩节：判据 1 的假日名从这一条来。
    const thanksgiving = parsed.result.notes.find((note) => note.day === '2026-11-26')
    expect(thanksgiving?.holidayName).toBe('Thanksgiving Day')
    expect(thanksgiving?.holidayKey).toBe('thanksgiving_day')
    // 07-03 是 07-04 的 observed 行：源给的日期就是它，不改写成 07-04。
    expect(parsed.result.notes.map((note) => note.day)).toContain('2026-07-03')
    // 耶稣受难日不是联邦假日，只在交易所闭市里出现。
    expect(parsed.result.notes.map((note) => note.day)).not.toContain('2026-04-03')
  })

  it('keeps the observed New Year row that the 2027 response files under 2027-12-31', () => {
    const parsed = parseNarwhalHolidays(fixture('usa-2027-holidays.json'), { year: 2027, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.result.notes).toHaveLength(12)
    expect(parsed.result.notes.map((note) => note.day)).toContain('2027-12-31')
  })

  it('refuses a response for another country instead of filing it under USA', () => {
    const body = JSON.parse(readFileSync(new URL('./fixtures/usa-2026-holidays.json', import.meta.url), 'utf8'))
    expect(parseNarwhalHolidays({ ...body, country: 'DEU' }, { year: 2026, observedAt }).state).toBe('shape-invalid')
  })

  it('refuses a body whose rows changed shape, and drops rows that are a different scope', () => {
    expect(parseNarwhalHolidays({ holidays: [{ date: '2026-01-01' }] }, { year: 2026, observedAt }).state).toBe('shape-invalid')
    expect(parseNarwhalHolidays({ holidays: 'nope' }, { year: 2026, observedAt }).state).toBe('shape-invalid')
    expect(parseNarwhalHolidays({}, { year: 2026, observedAt }).state).toBe('shape-invalid')
    // 州假日（`regional_public` + 分会区）不进口径，但必须被数出来。
    const parsed = parseNarwhalHolidays({
      country: 'USA',
      holidays: [
        { date: '2026-11-26', name: 'Thanksgiving Day', holiday_key: 'thanksgiving_day', scope: 'federal_government', subdivision_codes: [] },
        { date: '2026-11-27', name: 'State day', holiday_key: 'state_day', scope: 'regional_public', subdivision_codes: ['US-NY'] },
        { date: '2026-11-28', name: 'Subdivision only', holiday_key: 'sub_only', scope: 'federal_government', subdivision_codes: ['US-CA'] },
        { date: '2027-01-01', name: 'Next year', holiday_key: 'new_years_day', scope: 'federal_government', subdivision_codes: [] }
      ]
    }, { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.result.notes).toHaveLength(1)
    expect(parsed.result.dropped).toBe(3)
  })
})

describe('exchange closures', () => {
  it('reads the real XNYS/2026 response as 10 full closures and 2 early closes', () => {
    const parsed = parseNarwhalExchangeClosures(fixture('xnys-2026-closures.json'), { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    const notes = parsed.result.notes
    expect(notes).toHaveLength(12)
    expect(notes.filter((note) => note.noteKind === 'closed')).toHaveLength(10)
    const early = notes.filter((note) => note.noteKind === 'early-close')
    expect(early.map((note) => note.day)).toEqual(['2026-11-27', '2026-12-24'])
    // 源真的给了 13:00：兜底计数必须是 0，否则说明有人在源有值时还去用规则。
    expect(early.every((note) => note.closeLocal === '13:00')).toBe(true)
    expect(parsed.result.ruleFilledTimes).toBe(0)
    expect(notes.find((note) => note.day === '2026-11-26')?.dayType).toBe('full')
    expect(parsed.result.dropped).toBe(0)
  })

  it('keeps a half day as a trading day kind, never as a full closure', () => {
    const parsed = parseNarwhalExchangeClosures(fixture('xnys-2026-closures.json'), { year: 2026, observedAt })
    if (parsed.state !== 'ok') throw new Error('fixture must parse')
    const thanksgivingEve = parsed.result.notes.find((note) => note.day === '2026-11-27')
    expect(thanksgivingEve?.noteKind).toBe('early-close')
    expect(thanksgivingEve?.status).toBe('confirmed')
  })

  it('falls back to the published 13:00 only when the source gave no close time, and counts it', () => {
    const parsed = parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [{ date: '2026-11-27', name: 'Day after Thanksgiving', day_type: 'early_close', status: 'confirmed' }]
    }, { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.result.notes[0]?.closeLocal).toBe('13:00')
    expect(parsed.result.ruleFilledTimes).toBe(1)
  })

  it('records a delayed open only with the time the source actually gave', () => {
    const parsed = parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [
        { date: '2026-12-08', name: 'Delayed open', day_type: 'late_open', status: 'confirmed', opens_at: '10:00' },
        { date: '2026-12-09', name: 'Delayed open, no time', day_type: 'late_open', status: 'confirmed' }
      ]
    }, { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    const [withTime, withoutTime] = parsed.result.notes
    expect(withTime?.noteKind).toBe('late-open')
    expect(withTime?.openLocal).toBe('10:00')
    expect(withTime?.closeLocal).toBeUndefined()
    // 源没给时刻就不编：主句只能写「开市延后」。
    expect(withoutTime?.openLocal).toBeUndefined()
  })

  it('keeps the name the source gave for every closure kind, not just for federal holidays', () => {
    const parsed = parseNarwhalExchangeClosures(fixture('xnys-2026-closures.json'), { year: 2026, observedAt })
    if (parsed.state !== 'ok') throw new Error('fixture must parse')
    const byDay = new Map(parsed.result.notes.map((note) => [note.day, note]))
    // 4-03 耶稣受难日**只在交易所这一路出现**（联邦表里没有这一天）：没有名字，
    // 读者就只能看到「纽约证券交易所休市（假日）」——名字是源给的，我们以前只存了联邦那一路。
    expect(byDay.get('2026-04-03')?.holidayName).toBe('Good Friday')
    expect(byDay.get('2026-04-03')?.holidayKey).toBe('good_friday')
    // 两个半日市同样有名字：11-27 感恩节次日、12-24 平安夜。
    expect(byDay.get('2026-11-27')?.holidayName).toBe('Day after Thanksgiving')
    expect(byDay.get('2026-11-27')?.holidayKey).toBe('day_after_thanksgiving')
    expect(byDay.get('2026-12-24')?.holidayName).toBe('Christmas Eve')
    // 三种 note 都带：`full` 那条既有名字、`early_close` 两条也有。
    expect(parsed.result.notes.filter((note) => note.noteKind === 'closed').every((note) => note.holidayName !== undefined)).toBe(true)
    expect(parsed.result.notes.filter((note) => note.noteKind === 'early-close').every((note) => note.holidayName !== undefined)).toBe(true)
  })

  it('keeps the name on a delayed open too, and leaves the field out when the source gave none', () => {
    const parsed = parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [
        { date: '2026-12-08', name: 'National Day of Mourning', holiday_key: 'national_day_of_mourning',
          day_type: 'late_open', status: 'confirmed', opens_at: '10:00' },
        { date: '2026-12-09', day_type: 'late_open', status: 'confirmed' }
      ]
    }, { year: 2026, observedAt })
    if (parsed.state !== 'ok') throw new Error('body must parse')
    expect(parsed.result.notes[0]?.holidayName).toBe('National Day of Mourning')
    expect(parsed.result.notes[0]?.holidayKey).toBe('national_day_of_mourning')
    // 源没给名字：字段**缺席**，不是一个空串——空串会一路走到文案里变成「休市（）」。
    expect(Object.hasOwn(parsed.result.notes[1]!, 'holidayName')).toBe(false)
    expect(Object.hasOwn(parsed.result.notes[1]!, 'holidayKey')).toBe(false)
  })

  it('reads a blank name or key as absent, and refuses one that is not a string', () => {
    const parsed = parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [
        { date: '2026-11-27', name: '   ', holiday_key: '', day_type: 'early_close', status: 'confirmed', closes_at: '13:00' }
      ]
    }, { year: 2026, observedAt })
    if (parsed.state !== 'ok') throw new Error('blank name is not a shape change')
    expect(Object.hasOwn(parsed.result.notes[0]!, 'holidayName')).toBe(false)
    expect(Object.hasOwn(parsed.result.notes[0]!, 'holidayKey')).toBe(false)
    // 不是字符串 = 源改了形状，整批拒收（不许猜一个名字）。
    expect(parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [{ date: '2026-11-27', name: 42, day_type: 'full', status: 'confirmed' }]
    }, { year: 2026, observedAt }).state).toBe('shape-invalid')
  })

  it('refuses another MIC and a changed shape', () => {
    expect(parseNarwhalExchangeClosures({ mic: 'XNAS', closures: [] }, { year: 2026, observedAt }).state).toBe('shape-invalid')
    expect(parseNarwhalExchangeClosures({ closures: [] }, { year: 2026, observedAt }).state).toBe('shape-invalid')
    expect(parseNarwhalExchangeClosures({ mic: 'XNYS' }, { year: 2026, observedAt }).state).toBe('shape-invalid')
    const body = JSON.parse(readFileSync(new URL('./fixtures/xnys-2026-closures.json', import.meta.url), 'utf8'))
    const broken = { ...body, closures: [{ ...body.closures[0], closes_at: '1 pm' }] }
    expect(parseNarwhalExchangeClosures(broken, { year: 2026, observedAt }).state).toBe('shape-invalid')
  })

  it('drops an unknown day_type, an unconfirmed status and another year — never paints them as closed', () => {
    const parsed = parseNarwhalExchangeClosures({
      mic: 'XNYS', closures: [
        { date: '2026-01-01', name: 'Holiday', day_type: 'full', status: 'confirmed' },
        { date: '2026-03-02', name: 'Closed for a funeral', day_type: 'emergency', status: 'confirmed' },
        { date: '2026-03-03', name: 'Maybe', day_type: 'full', status: 'unconfirmed' },
        { date: '2027-01-01', name: 'Next year', day_type: 'full', status: 'confirmed' }
      ]
    }, { year: 2026, observedAt })
    expect(parsed.state).toBe('ok')
    if (parsed.state !== 'ok') return
    expect(parsed.result.notes.map((note) => note.day)).toEqual(['2026-01-01'])
    expect(parsed.result.dropped).toBe(3)
  })

  it('refuses an observedAt that is not a canonical instant', () => {
    expect(parseNarwhalExchangeClosures(fixture('xnys-2026-closures.json'), { year: 2026, observedAt: '2026-11-25 11:05' }).state).toBe('shape-invalid')
    expect(parseNarwhalHolidays(fixture('usa-2026-holidays.json'), { year: 2026, observedAt: 'not-an-instant' }).state).toBe('shape-invalid')
  })
})

describe('request urls', () => {
  it('uses the three-letter country and MIC paths the API actually requires', () => {
    // 两位国家码会 400（`country: String should match pattern '^[A-Z]{3}$'`），所以三位是硬要求。
    expect(narwhalHolidaysUrl('USA', 2026)).toBe('https://api.narwhalapi.com/v1/calendars/holidays/USA/2026')
    expect(narwhalExchangeClosuresUrl('XNYS', 2026)).toBe('https://api.narwhalapi.com/v1/calendars/exchanges/XNYS/closures?year=2026')
  })
})
