import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import type { CalendarDayNote } from '@capabilities/event-watch'
import {
  calendarDayNotesAvailability,
  loadUsEquityTradingDayClosures,
  readCalendarDayNoteFetchStates,
  readCalendarDayNotes,
  recordCalendarDayNoteFetch,
  writeCalendarDayNotes
} from '@capabilities/event-watch'

const observedAt = '2026-11-25T11:05:00.000Z'

const note = (overrides: Partial<CalendarDayNote> = {}): CalendarDayNote => Object.freeze({
  day: '2026-11-26', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'closed',
  holidayKey: 'thanksgiving_day', holidayName: 'Thanksgiving Day', dayType: 'full', status: 'confirmed',
  observedAt, ...overrides
})

function database() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  return storage
}

describe('day notes storage', () => {
  it('creates the two tables at migration version 22 and stays idempotent', () => {
    const storage = database()
    try {
      const names = (storage.database.prepare("select name from sqlite_schema where type='table' order by name").all() as { name: string }[])
        .map((row) => row.name)
      expect(names).toContain('mi_calendar_day_notes')
      expect(names).toContain('mi_calendar_day_note_fetch')
      const versions = (storage.database.prepare('select version from mi_macro_calendar_migrations order by version').all() as { version: number }[])
        .map((row) => row.version)
      // 22 = R47 两张休市表；23 = R46 的到期快照表（后落的顺延）；
      // 24 = R46 的月度日程兜底表；25 = R46 的按档到期表与轮次表；
      // 29 = 解读重生成留历史（主键加 generation，用户 2026-12-13）。
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 22, 23, 24, 25, 26, 27, 28, 29])
      // 二次 ensure 不报错、也不多一行版本。
      migrateMacroCalendarSchema(storage.database)
      expect(storage.database.prepare('select count(*) n from mi_macro_calendar_migrations where version = 22').get()).toEqual({ n: 1 })
    } finally { storage.close() }
  })

  it('upserts by day and kind, so a second fetch of the same year does not duplicate rows', () => {
    const storage = database()
    try {
      const db = storage.database
      writeCalendarDayNotes(db, [note(), note({ noteKind: 'holiday', scopeKind: 'country', scopeCode: 'USA', dayType: undefined, closeLocal: undefined })], 'macro-calendar-narwhal-holidays')
      writeCalendarDayNotes(db, [note({ observedAt: '2026-11-26T11:05:00.000Z' })], 'macro-calendar-narwhal-holidays')
      const rows = db.prepare('select count(*) n from mi_calendar_day_notes').get() as { n: number }
      expect(rows.n).toBe(2)
      // 同一主键的后一次写入覆盖证据（观测时刻），不是新增一行。
      expect(db.prepare("select observed_at from mi_calendar_day_notes where day = '2026-11-26' and note_kind = 'closed'").get())
        .toEqual({ observed_at: '2026-11-26T11:05:00.000Z' })
    } finally { storage.close() }
  })

  it('reads one month only, keeps provisional rows visible, and drops an unknown kind', () => {
    const storage = database()
    try {
      const db = storage.database
      writeCalendarDayNotes(db, [
        note({ day: '2026-11-27', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00', holidayKey: 'day_after_thanksgiving' }),
        note({ day: '2026-12-24', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00', status: 'provisional' }),
        note({ day: '2026-11-26', scopeKind: 'country', scopeCode: 'USA', noteKind: 'holiday' })
      ], 'macro-calendar-narwhal-holidays')
      // 表约束挡写入，挡不住「以后有人改约束」：读侧必须自己丢未知档并计数。
      db.exec('pragma ignore_check_constraints = on')
      db.prepare(`insert into mi_calendar_day_notes (day, scope_kind, scope_code, note_kind, source_provider_id, observed_at)
                  values ('2026-11-30', 'exchange', 'XNYS', 'half-day', 'macro-calendar-narwhal-holidays', ?)`).run(observedAt)
      db.exec('pragma ignore_check_constraints = off')

      const november = readCalendarDayNotes(db, '2026-11')
      expect(november.notes.map((entry) => entry.day).sort()).toEqual(['2026-11-26', '2026-11-27'])
      expect(november.dropped).toBe(1)
      expect(november.notes.find((entry) => entry.day === '2026-11-27')?.closeLocal).toBe('13:00')
      expect(readCalendarDayNotes(db, '2026-12').notes[0]?.status).toBe('provisional')
    } finally { storage.close() }
  })

  it('answers "was this year fetched" from the fetch table, not from whether rows exist', () => {
    const storage = database()
    try {
      const db = storage.database
      expect(readCalendarDayNoteFetchStates(db, 2026)).toMatchObject({
        country: { state: 'never' }, exchange: { state: 'never' }
      })
      recordCalendarDayNoteFetch(db, { year: 2026, scopeKind: 'exchange', scopeCode: 'XNYS', state: 'failed', failureCode: 'http-429', fetchedAt: '2026-11-25T11:05:00.000Z' })
      recordCalendarDayNoteFetch(db, { year: 2026, scopeKind: 'country', scopeCode: 'USA', state: 'ok', fetchedAt: '2026-11-25T11:05:00.000Z' })
      expect(readCalendarDayNoteFetchStates(db, 2026)).toMatchObject({
        country: { state: 'ok' },
        exchange: { state: 'failed', failureCode: 'http-429' }
      })
      // 成功的那一年：缺行才是「这一天没有休市」。
      recordCalendarDayNoteFetch(db, { year: 2026, scopeKind: 'exchange', scopeCode: 'XNYS', state: 'ok', fetchedAt: '2026-11-25T12:05:00.000Z' })
      expect(readCalendarDayNoteFetchStates(db, 2026).exchange.state).toBe('ok')
    } finally { storage.close() }
  })
})

describe('trading-day closures', () => {
  it('refuses to answer for a year that was never fetched — the caller must fall back to the rules', () => {
    const storage = database()
    try {
      expect(loadUsEquityTradingDayClosures(storage.database, [2026])).toBeUndefined()
      recordCalendarDayNoteFetch(storage.database, { year: 2026, scopeKind: 'exchange', scopeCode: 'XNYS', state: 'failed', failureCode: 'network', fetchedAt: observedAt })
      expect(loadUsEquityTradingDayClosures(storage.database, [2026])).toBeUndefined()
    } finally { storage.close() }
  })

  it('reads confirmed closures and early close times, and ignores provisional rows', () => {
    const storage = database()
    try {
      const db = storage.database
      recordCalendarDayNoteFetch(db, { year: 2026, scopeKind: 'exchange', scopeCode: 'XNYS', state: 'ok', fetchedAt: observedAt })
      recordCalendarDayNoteFetch(db, { year: 2026, scopeKind: 'country', scopeCode: 'USA', state: 'ok', fetchedAt: observedAt })
      writeCalendarDayNotes(db, [
        note({ day: '2026-11-26' }),
        note({ day: '2026-11-27', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00' }),
        note({ day: '2026-12-24', noteKind: 'early-close', dayType: 'early_close', closeLocal: '13:00', status: 'provisional' }),
        note({ day: '2026-11-26', scopeKind: 'country', scopeCode: 'USA', noteKind: 'holiday', dayType: undefined, closeLocal: undefined })
      ], 'macro-calendar-narwhal-holidays')
      const closures = loadUsEquityTradingDayClosures(db, [2026])
      expect(closures?.closed.has('2026-11-26')).toBe(true)
      expect(closures?.earlyClose.get('2026-11-27')).toBe('13:00')
      // 待确认的半日市：存着，但不进判定。
      expect(closures?.earlyClose.has('2026-12-24')).toBe(false)
      // 假日行不是休市行：`XNYS` 那天开市时不许被算成关。
      expect(closures?.closed.has('2026-10-12')).toBe(false)
      expect(loadUsEquityTradingDayClosures(db, [2026, 2027])).toBeUndefined()
    } finally { storage.close() }
  })
})

describe('an old database (v21) opens on the new build', () => {
  it('adds the two tables, keeps the rows already written, and is safe to run twice', () => {
    const storage = database()
    try {
      const db = storage.database
      // 模拟本分支之前的库：没有两张新表、版本止于 21（1–12 建表 + 14/18/19/21 数据迁移）。
      db.exec('drop table mi_calendar_day_notes; drop table mi_calendar_day_note_fetch;')
      db.exec('delete from mi_macro_calendar_migrations where version = 22')
      for (const version of [14, 18, 19, 21]) db.prepare('insert or ignore into mi_macro_calendar_migrations(version) values (?)').run(version)
      db.prepare(`insert into mi_macro_calendar_release_rows
        (release_id, provider_id, country_code, scheduled_date, scheduled_at, date_basis, time_precision, status, values_json, detected_at, recorded_at, schema_version)
        values ('rel-old', 'narwhal', 'USA', '2026-11-13', null, 'indicative', 'date', 'scheduled', '[]', ?, ?, 1)`)
        .run(observedAt, observedAt)
      const before = db.prepare('select count(*) n from mi_macro_calendar_release_rows').get()

      migrateMacroCalendarSchema(db)
      expect(db.prepare("select count(*) n from sqlite_schema where type='table' and name='mi_calendar_day_notes'").get()).toEqual({ n: 1 })
      expect(db.prepare('select count(*) n from mi_macro_calendar_release_rows').get()).toEqual(before)
      expect(db.prepare('select count(*) n from mi_macro_calendar_migrations where version = 22').get()).toEqual({ n: 1 })
      migrateMacroCalendarSchema(db)
      expect(db.prepare('select count(*) n from mi_macro_calendar_migrations where version = 22').get()).toEqual({ n: 1 })
    } finally { storage.close() }
  })
})

/**
 * **「这一年休市表能不能用」只判一次**（R47 §5.2 / §6.1）：页面/卡片与交易日集合过去各判一次，
 * 判据还不一样（页面要两个 scope、交易日只要 exchange）。结果假日接口挂了时：日历说「读不到」，
 * 日报照样按「表」算、还 nowhere 说 basis——同一件事实两个说法。
 *
 * 现在两处都从 `calendarDayNotesAvailability` 取同一个判定：**两个 scope 都 ok 才算可用**。
 * 影响面写在这里，免得下一个人当 bug 改回去：
 * - 假日接口挂了 → 日历不画标记（判据 3 不允许把「不知道」画成开市）；
 * - 同一时刻交易日集合也退回规则（`basis='rule'`），并写 `trading-day-rule-fallback`；
 *   代价是规则不认特别休市，可能把国葬那天算成交易日——所以那条日志必须留在。
 * - 读者把源关掉 → 两处同样按「不可用」处理（§6.3 明文要求 basis='rule'）。
 */
describe('one judgement decides whether the closure table can be used', () => {
  const fetched = (
    db: ReturnType<typeof database>['database'],
    scopeKind: 'country' | 'exchange',
    state: 'ok' | 'failed',
    failureCode?: string
  ) => recordCalendarDayNoteFetch(db, {
    year: 2026,
    scopeKind,
    scopeCode: scopeKind === 'country' ? 'USA' : 'XNYS',
    state,
    fetchedAt: observedAt,
    ...(failureCode === undefined ? {} : { failureCode })
  })

  it('says the year is unusable when only the holiday scope failed', () => {
    const storage = database()
    try {
      const db = storage.database
      fetched(db, 'exchange', 'ok')
      fetched(db, 'country', 'failed', 'http-500')
      writeCalendarDayNotes(db, [note()], 'macro-calendar-narwhal-holidays')
      const availability = calendarDayNotesAvailability(db, 2026)
      expect(availability).toMatchObject({ state: 'unavailable', basis: 'rule', missingScopes: ['country'] })
      // **两个消费者同一判断**：页面说不读不到，交易日集合也不许拿这张表去算。
      expect(loadUsEquityTradingDayClosures(db, [2026])).toBeUndefined()
      expect(loadUsEquityTradingDayClosures(db, [2026], { sourceEnabled: true })).toBeUndefined()
    } finally { storage.close() }
  })

  it('says the year is usable only when both scopes answered', () => {
    const storage = database()
    try {
      const db = storage.database
      fetched(db, 'exchange', 'ok')
      fetched(db, 'country', 'ok')
      writeCalendarDayNotes(db, [note()], 'macro-calendar-narwhal-holidays')
      expect(calendarDayNotesAvailability(db, 2026)).toMatchObject({
        state: 'available', basis: 'source', missingScopes: []
      })
      expect(loadUsEquityTradingDayClosures(db, [2026])).toBeDefined()
    } finally { storage.close() }
  })

  it('treats the reader’s own switch as "not usable" everywhere — and says why', () => {
    const storage = database()
    try {
      const db = storage.database
      fetched(db, 'exchange', 'ok')
      fetched(db, 'country', 'ok')
      writeCalendarDayNotes(db, [note()], 'macro-calendar-narwhal-holidays')
      expect(calendarDayNotesAvailability(db, 2026, { sourceEnabled: false })).toMatchObject({
        state: 'disabled', basis: 'rule', reason: 'source-disabled', missingScopes: []
      })
      // §6.3 明文：源被读者关掉时 basis='rule'，不许继续拿旧表冒充事实。
      expect(loadUsEquityTradingDayClosures(db, [2026], { sourceEnabled: false })).toBeUndefined()
    } finally { storage.close() }
  })
})
