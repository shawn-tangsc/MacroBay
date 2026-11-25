import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { calendarImportanceGradeForRow } from '../calendarEventImportance'
import { ensureCalendarStandardTables } from '../marketCalendarStandardTable'
import { writeOptionsExpirySchedule, lastFridayOfMonth, optionsExpiryDates, optionsExpirySchedulePolicy } from './optionsExpirySchedule'
import { optionsExpirySnapshotPolicy } from './optionsExpiryAggregator'

describe('options expiry dates (R46 §4)', () => {
  /**
   * 到期时刻**只有一处字面量**（聚合口径那一处），排期引用它。
   *
   * 两处各写一个 8 时，改了聚合那侧、排期这侧没改：生成的事件行落在 09:00，采集按 08:00 算，
   * 那条行永远匹配不上快照——卡片上那一天就是「暂时读不到」，而没有任何一处报错。
   */
  it('takes the expiry hour from the aggregation policy instead of writing a second 8', () => {
    expect(optionsExpirySchedulePolicy.expiryHourUtc).toBe(optionsExpirySnapshotPolicy.expiryHourUtc)
  })

  it('is the last Friday of the month at 08:00 UTC', () => {
    expect(lastFridayOfMonth(2026, 11)).toBe('2026-11-27')
    expect(lastFridayOfMonth(2026, 12)).toBe('2026-12-25')
    expect(lastFridayOfMonth(2026, 1)).toBe('2026-01-30')
    // 2026-04 的最后一个周五是 24 日（30 日是周四）。
    expect(lastFridayOfMonth(2026, 4)).toBe('2026-04-24')
  })

  it('writes one event per month — a quarter end is the same row, not a second one', () => {
    const dates = optionsExpiryDates('2026-11-25', 14)
    expect(dates).toHaveLength(14)
    // 2026-12 是季度月：仍只有一条，只在读侧带 quarterly 标记。
    const december = dates.filter((date) => date.day.startsWith('2026-12'))
    expect(december).toHaveLength(1)
    expect(december[0]).toMatchObject({ day: '2026-12-25', scheduledAt: '2026-12-25T08:00:00.000Z', quarterly: true })
    expect(dates.filter((date) => date.quarterly).every((date) => ['03', '06', '09', '12'].includes(date.day.slice(5, 7)))).toBe(true)
    expect(new Set(dates.map((date) => date.day)).size).toBe(dates.length)
  })

  it('keeps today when today is the expiry day, and starts from the next month otherwise', () => {
    const onTheDay = optionsExpiryDates('2026-11-27', 2)
    expect(onTheDay[0]?.day).toBe('2026-11-27')
    const after = optionsExpiryDates('2026-11-28', 2)
    expect(after[0]?.day).toBe('2026-12-25')
  })

  it('refuses an unreadable anchor instead of writing rows from a bad date', () => {
    expect(optionsExpiryDates('not-a-day', 3)).toEqual([])
    expect(optionsExpiryDates('2026-11-25', 0)).toEqual([])
  })
})

describe('writing the schedule into the standard table', () => {
  const seed = () => {
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    ensureCalendarStandardTables(storage.database)
    return storage
  }

  it('writes graded rows once and stays idempotent on the second start', () => {
    const storage = seed()
    try {
      const first = writeOptionsExpirySchedule(storage.database, { now: '2026-11-25T19:00:00.000Z' })
      expect(first.written).toBe(14)
      const rows = storage.database.prepare(
        `select metric_key, country_code, period_key, scheduled_at, event_type, row_kind, value_state,
                values_json, importance_grade, source_provider_id, source_event_id
           from mi_calendar_events where metric_key = 'evt.options-expiry' order by period_key`
      ).all() as unknown as readonly Record<string, unknown>[]
      expect(rows).toHaveLength(14)
      const december = rows.find((row) => row.period_key === '2026-12-25')
      expect(december).toMatchObject({
        country_code: 'GLB', scheduled_at: '2026-12-25T08:00:00.000Z', event_type: 'financial-event',
        row_kind: 'release', value_state: 'missing', values_json: '{}',
        importance_grade: 'high', source_provider_id: 'deribit-options',
        source_event_id: 'deribit:options-expiry:2026-12-25'
      })
      writeOptionsExpirySchedule(storage.database, { now: '2026-11-26T09:00:00.000Z' })
      expect(storage.database.prepare("select count(*) n from mi_calendar_events where metric_key = 'evt.options-expiry'").get())
        .toEqual({ n: 14 })
    } finally { storage.close() }
  })

  it('grades the event high through the event-key family, without an indicator code', () => {
    // 档表按（辖区, 族）查：GLB + OPTIONS_EXPIRY 必须命中，否则这条高重要性事件会静默未分级。
    expect(calendarImportanceGradeForRow({ countryCode: 'GLB', metricKey: 'evt.options-expiry' })).toBe('high')
  })
})
