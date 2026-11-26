import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { calendarImportanceGradeForRow } from '../calendarEventImportance'
import { ensureCalendarStandardTables } from '../marketCalendarStandardTable'
import {
  writeOptionsExpirySchedule, lastFridayOfMonth, optionsExpiryDates, optionsExpirySchedulePolicy,
  optionsExpiryScheduleDifferences, optionsExpiryScheduleDifferenceLine
} from './optionsExpirySchedule'
import { optionsExpirySnapshotPolicy } from './optionsExpiryAggregator'

describe('options expiry dates (R46 §4)', () => {
  /**
   * 到期时刻**只有一处字面量**（聚合口径那一处），排期引用它。
   *
   * 规则兜底那一侧（源没给这个月时）与聚合口径共用同一个字面量；两处各写一个 8，改了这侧忘了那侧，
   * 事件行与规则就悄悄分叉了——而源优先那一侧的时刻来自源，本来就不该套这个值。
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

/**
 * **源优先、规则兜底**（用户 2026-11-26 拍：两者结合，规则当兜底）。
 *
 * 判据只有 `mergeOptionsExpirySchedule` 一份；这三条钉住它的三个方向：
 * 源给了就用源（含**时刻**）／源没给也永远有行（兜底不是可选项）／对不上只报一条、两端值都在。
 */
describe('source-first expiry schedule with a rule fallback', () => {
  const seed = () => {
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    ensureCalendarStandardTables(storage.database)
    return storage
  }

  it('takes the source’s date and time for a month the source reports, instead of the rule', () => {
    const storage = seed()
    try {
      // 源把 2026-12 挪到 12-24 07:30Z；规则说 12-25 08:00Z。旧实现只会写规则值。
      const result = writeOptionsExpirySchedule(storage.database, {
        now: '2026-11-25T19:00:00.000Z',
        source: [{ month: '2026-12', expiryDate: '2026-12-24', scheduledAt: '2026-12-24T07:30:00.000Z' }]
      })
      const december = storage.database.prepare(
        `select period_key, scheduled_at from mi_calendar_events
          where metric_key = 'evt.options-expiry' and period_key like '2026-12-%'`
      ).all() as unknown as readonly Record<string, unknown>[]
      // 身份仍按到期日：源给的这一天**只有一行**，且时刻就是源给的那一个。
      expect(december).toEqual([{ period_key: '2026-12-24', scheduled_at: '2026-12-24T07:30:00.000Z' }])
      expect(result.differences).toEqual([{
        month: '2026-12',
        rule: { day: '2026-12-25', scheduledAt: '2026-12-25T08:00:00.000Z' },
        source: { day: '2026-12-24', scheduledAt: '2026-12-24T07:30:00.000Z' }
      }])
    } finally { storage.close() }
  })

  it('leaves the older rule row in place when the source moves the day — report, never delete', () => {
    const storage = seed()
    try {
      // 先按规则写过一轮（12-25），后来源把 12 月挪到 12-24：旧行**不删**（日历时序有审计要求，
      // 删行要单独定），新的一行按源的身份写下；差异由日志承担，不是由删除承担。
      writeOptionsExpirySchedule(storage.database, { now: '2026-11-25T19:00:00.000Z' })
      const result = writeOptionsExpirySchedule(storage.database, {
        now: '2026-11-26T09:00:00.000Z',
        source: [{ month: '2026-12', expiryDate: '2026-12-24', scheduledAt: '2026-12-24T07:30:00.000Z' }]
      })
      const december = storage.database.prepare(
        `select period_key, scheduled_at from mi_calendar_events
          where metric_key = 'evt.options-expiry' and period_key like '2026-12-%'
          order by period_key`
      ).all() as unknown as readonly Record<string, unknown>[]
      expect(december).toEqual([
        { period_key: '2026-12-24', scheduled_at: '2026-12-24T07:30:00.000Z' },
        { period_key: '2026-12-25', scheduled_at: '2026-12-25T08:00:00.000Z' }
      ])
      expect(result.differences).toHaveLength(1)
    } finally { storage.close() }
  })

  it('still writes every month from the rule when the source reports nothing', () => {
    const storage = seed()
    try {
      // 采集没跑／代理不通／源没返回：这里就是「源为空」，行必须照样在。
      const result = writeOptionsExpirySchedule(storage.database, { now: '2026-11-25T19:00:00.000Z', source: [] })
      expect(result.written).toBe(14)
      expect(result.differences).toEqual([])
      expect(result.dates.every((entry) => entry.basis === 'rule')).toBe(true)
      const december = storage.database.prepare(
        `select scheduled_at from mi_calendar_events
          where metric_key = 'evt.options-expiry' and period_key = '2026-12-25'`
      ).get() as unknown as Record<string, unknown>
      expect(december).toEqual({ scheduled_at: '2026-12-25T08:00:00.000Z' })
    } finally { storage.close() }
  })

  it('fills the months the source skipped from the rule, month by month', () => {
    const storage = seed()
    try {
      writeOptionsExpirySchedule(storage.database, {
        now: '2026-11-25T19:00:00.000Z',
        source: [{ month: '2026-12', expiryDate: '2026-12-25', scheduledAt: '2026-12-25T08:00:00.000Z' }]
      })
      const rows = storage.database.prepare(
        `select period_key, scheduled_at from mi_calendar_events
          where metric_key = 'evt.options-expiry' order by period_key`
      ).all() as unknown as readonly Record<string, unknown>[]
      // 一个月一行、不多不少；源只说了 12 月，其余 13 个月仍由规则给。
      expect(rows).toHaveLength(14)
      expect(rows.filter((row) => String(row.period_key).startsWith('2026-12'))).toEqual([
        { period_key: '2026-12-25', scheduled_at: '2026-12-25T08:00:00.000Z' }
      ])
    } finally { storage.close() }
  })

  it('keeps one identity when the source agrees, so a month never doubles', () => {
    const storage = seed()
    try {
      writeOptionsExpirySchedule(storage.database, { now: '2026-11-25T19:00:00.000Z' })
      const result = writeOptionsExpirySchedule(storage.database, {
        now: '2026-11-26T09:00:00.000Z',
        source: [{ month: '2026-12', expiryDate: '2026-12-25', scheduledAt: '2026-12-25T08:00:00.000Z' }]
      })
      expect(result.differences).toEqual([])
      expect(storage.database.prepare("select count(*) n from mi_calendar_events where metric_key = 'evt.options-expiry'").get())
        .toEqual({ n: 14 })
    } finally { storage.close() }
  })

  it('reports exactly one difference line per differing month, carrying both ends', () => {
    const differences = optionsExpiryScheduleDifferences({
      afterDay: '2026-11-25',
      source: [
        { month: '2026-12', expiryDate: '2026-12-24', scheduledAt: '2026-12-24T07:30:00.000Z' },
        { month: '2027-01', expiryDate: '2027-01-29', scheduledAt: '2027-01-29T08:00:00.000Z' }
      ]
    })
    // 只有 12 月对不上：1 月与规则一致，不写空日志。
    expect(differences).toHaveLength(1)
    expect(optionsExpiryScheduleDifferenceLine(differences[0]!)).toEqual({
      marker: 'options-expiry.schedule-difference',
      month: '2026-12',
      rule: { day: '2026-12-25', scheduledAt: '2026-12-25T08:00:00.000Z' },
      source: { day: '2026-12-24', scheduledAt: '2026-12-24T07:30:00.000Z' }
    })
  })
})
