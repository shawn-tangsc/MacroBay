import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from './macroCalendarSqlite'
import { migrateMacroCalendarSchema } from './macroCalendarSchema'
import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { writeCalendarDayNotes } from './narwhal-holidays/calendarDayNotesStore'
import { marketStructureEventKey, marketStructurePolicy, writeMarketStructureSchedule } from './marketStructureWrite'
import type { MarketStructureOverride } from './marketStructureSchedule'

/**
 * 规则日程的「写库」那一半（Chief 2026-11 分给关键指标，界面那一半归日历线）。
 *
 * 这里用**真 SQLite**（`node:sqlite` 内存库 + 真迁移 + 真写入端），不 mock：判据是
 * 「标准表里到底有没有那一行、行上的列对不对」，纯函数断不出这个。
 */
function openDatabase() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  ensureCalendarStandardTables(storage.database)
  return storage
}

const rowsOf = (database: ReturnType<typeof openDatabase>, metricKey: string): readonly Record<string, unknown>[] =>
  database.database.prepare(
    `select metric_key, country_code, period_key, scheduled_date, scheduled_at, time_precision, status, event_type,
            row_kind, value_state, values_json, parser_version, source_provider_id
       from mi_calendar_events where metric_key = ? order by period_key`
  ).all(metricKey) as unknown as readonly Record<string, unknown>[]

const NOW = '2026-12-01T00:00:00.000Z'

describe('writing the market-structure rules into the standard table', () => {
  it('writes ordinary event rows, one per rule day', () => {
    const storage = openDatabase()
    try {
      const result = writeMarketStructureSchedule(storage.database, { now: NOW })
      const quadWitching = rowsOf(storage, 'evt.quad-witching')
      expect(quadWitching.map((row) => row.period_key))
        .toEqual(['2026-12-18', '2027-03-19', '2027-06-18', '2027-09-17', '2027-12-17'])
      expect(quadWitching[0]).toMatchObject({
        country_code: 'GLB', scheduled_date: '2026-12-18', time_precision: 'date', status: 'scheduled',
        event_type: 'financial-event', row_kind: 'release', value_state: 'missing', values_json: '{}',
        parser_version: marketStructurePolicy.ruleParserVersion, source_provider_id: 'market-structure-rule'
      })
      // 规则只给日期：没有时刻就不编一个（`date` 精度 + 空 `scheduled_at`）。
      expect(quadWitching[0]!.scheduled_at).toBeNull()
      expect(result.written).toBeGreaterThan(0)
    } finally { storage.close() }
  })

  it('maps each rule to exactly one event key', () => {
    expect(marketStructureEventKey('market.quad-witching')).toBe('evt.quad-witching')
    expect(marketStructureEventKey('market.monthly-options-expiry')).toBe('evt.options-expiry')
    // 月度期权到期那一条日期算法不在这里：它一条都不该由本模块写。
    const storage = openDatabase()
    try {
      writeMarketStructureSchedule(storage.database, { now: NOW })
      expect(rowsOf(storage, 'evt.options-expiry')).toEqual([])
    } finally { storage.close() }
  })

  it('stays idempotent: a second run adds no rows', () => {
    const storage = openDatabase()
    try {
      const first = writeMarketStructureSchedule(storage.database, { now: NOW })
      const count = (): unknown => storage.database.prepare('select count(*) n from mi_calendar_events').get()
      const afterFirst = count()
      const second = writeMarketStructureSchedule(storage.database, { now: '2026-12-02T00:00:00.000Z' })
      expect(second.written).toBe(first.written)
      expect(count()).toEqual(afterFirst)
    } finally { storage.close() }
  })

  /**
   * 同一天来源已有同义标记时不写第二条（Chief 2026-11 定）：显示只出一次、来源优先，
   * 来源还带着 13:00 收盘。两边数据都留——我们只是不写重复那一行。
   */
  it('skips a half day the source already marks, and says so', () => {
    const storage = openDatabase()
    try {
      writeCalendarDayNotes(storage.database, [{
        day: '2026-12-24', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'early-close',
        holidayName: 'Christmas Eve', closeLocal: '13:00', observedAt: '2026-11-26T00:00:00.000Z'
      }], 'macro-calendar-narwhal-holidays')
      const result = writeMarketStructureSchedule(storage.database, { now: NOW })
      expect(rowsOf(storage, 'evt.half-day-christmas-eve').map((row) => row.period_key)).toEqual([])
      expect(result.skippedBySourceMarker).toContainEqual({ ruleId: 'market.half-day-christmas-eve', day: '2026-12-24' })
    } finally { storage.close() }
  })

  it('still writes the half day when the source has nothing for that day', () => {
    const storage = openDatabase()
    try {
      writeCalendarDayNotes(storage.database, [{
        day: '2026-12-25', scopeKind: 'exchange', scopeCode: 'XNYS', noteKind: 'closed',
        holidayName: 'Christmas Day', observedAt: '2026-11-26T00:00:00.000Z'
      }], 'macro-calendar-narwhal-holidays')
      writeMarketStructureSchedule(storage.database, { now: NOW })
      expect(rowsOf(storage, 'evt.half-day-christmas-eve').map((row) => row.period_key)).toEqual(['2026-12-24'])
    } finally { storage.close() }
  })

  /** 2027-12-24 是补休（整日休市），不是半日市：规则表不生成，写库这边也不许补一条。 */
  it('never writes a half day on a day that is closed all day', () => {
    const storage = openDatabase()
    try {
      writeMarketStructureSchedule(storage.database, { now: NOW })
      const days = rowsOf(storage, 'evt.half-day-christmas-eve').map((row) => row.period_key)
      expect(days).not.toContain('2027-12-24')
    } finally { storage.close() }
  })

  it('marks an overridden day and goes back when the override is removed', () => {
    const storage = openDatabase()
    const override: MarketStructureOverride = {
      ruleId: 'market.index-reconstitution-annual', year: 2027, day: '2027-06-24',
      reason: '官方改期', source: 'index provider notice'
    }
    try {
      writeMarketStructureSchedule(storage.database, { now: NOW, overrides: [override] })
      const rows = rowsOf(storage, 'evt.index-reconstitution-annual')
      const overridden = rows.find((row) => row.period_key === '2027-06-24')
      expect(overridden?.parser_version).toBe(marketStructurePolicy.overrideParserVersion)
      // 两端都留：规则那一天照样是一条，只是标记为规则。
      const ruleRow = rows.find((row) => row.period_key === '2027-06-25')
      expect(ruleRow?.parser_version).toBe(marketStructurePolicy.ruleParserVersion)
      // 删掉覆盖行：回到规则日，覆盖那条不再写（旧行的事另案，别把它当成本次生成）。
      const withoutOverride = writeMarketStructureSchedule(storage.database, { now: NOW })
      expect(withoutOverride.overridden).toEqual([])
      expect(rowsOf(storage, 'evt.index-reconstitution-annual').map((row) => row.period_key)).toContain('2027-06-25')
    } finally { storage.close() }
  })

  /**
   * 四个结构字段真的落到列上（架构师 2026-12-02）：同族身份、相位、日内时点、日期出处。
   * 把写入端任何一项拿掉，这条就必须红——它是「三处显」唯一的机器可判依据。
   */
  it('writes the four structure fields, one row per timepoint', () => {
    const storage = openDatabase()
    try {
      writeMarketStructureSchedule(storage.database, { now: NOW })
      const rows = (metricKey: string): Array<Record<string, unknown>> => storage.database.prepare(
        `select period_key, family_key, phase, day_timing, date_basis from mi_calendar_events
          where metric_key = ? order by period_key`
      ).all(metricKey) as unknown as Array<Record<string, unknown>>
      const cell = (row: Record<string, unknown>): string =>
        `${row.period_key}|${row.family_key}|${row.phase}|${row.day_timing}|${row.date_basis}`
      // 纳指年度重排：公告 / 执行 / 生效三个时点各自一行、同族、出处都是官方（Nasdaq 方法学）。
      expect(rows('evt.index-rebalance-annual').filter((row) => String(row.period_key).startsWith('2026-12')).map(cell))
        .toEqual([
          '2026-12-11|market.index-rebalance-annual:2026-Q4|announcement|after-close|official',
          '2026-12-18|market.index-rebalance-annual:2026-Q4|execution|close|official',
          '2026-12-21|market.index-rebalance-annual:2026-Q4|effective|open|official'
        ])
      // 季度调整：执行 12-18、生效 12-21，两行都按规则推算（标普公告 403，取不到第一手）。
      expect(rows('evt.index-rebalance-quarterly').filter((row) => String(row.period_key).startsWith('2026-12')).map(cell))
        .toEqual([
          '2026-12-18|market.index-rebalance-quarterly:2026-Q4|execution|close|rule-derived',
          '2026-12-21|market.index-rebalance-quarterly:2026-Q4|effective|open|rule-derived'
        ])
      // 单点结构日必须写 single：留空就会让「有没有相位」只能靠空值猜。
      expect(rows('evt.quad-witching').every((row) => row.phase === 'single' && row.day_timing === 'close')).toBe(true)
    } finally { storage.close() }
  })

  it('does not write ranges as rows', () => {
    const storage = openDatabase()
    try {
      const result = writeMarketStructureSchedule(storage.database, { now: NOW })
      // 区间只回给调用方记日志：里面一条「税损收割季」的行都不许出现在标准表。
      expect(result.ranges.length).toBeGreaterThan(0)
      expect(rowsOf(storage, 'evt.tax-loss-harvest')).toEqual([])
    } finally { storage.close() }
  })
})
