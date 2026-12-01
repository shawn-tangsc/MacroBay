import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { createMacroCalendarSqlite } from './macroCalendarSqlite'
import { migrateMacroCalendarSchema } from './macroCalendarSchema'
import { ensureCalendarStandardTables, upsertCalendarStandardRow, type CalendarStandardRow }
  from './marketCalendarStandardTable'
import { createStandardMonthPageReader } from './marketCalendarStandardMonthPage'
import { optionsExpiryDaysForMonth } from './macroCalendarMonthLevelProviders'
import { writeOptionsExpiryRound } from './options-expiry/optionsExpiryDaysStore'
import { readOptionsExpiryPageEntries } from './options-expiry/optionsExpiryPageRead'
import type { OptionsExpiryPeriodRow, OptionsExpiryRoundSummary } from './options-expiry/optionsExpiryAggregator'

/**
 * **「问哪几天的到期规模」是并集**：到期事件日 ∪ 到期表里这个月有行的日子。
 *
 * 2026-11-26 的真机现象：`mi_options_expiry_days` 里 11-26（day）、11-28（day）、12-04（week）都有数，
 * 而 `mi_calendar_events` 只有月末行——读侧只从事件行推日子，于是这些天从来没被问过，界面看不到。
 */
const observedAt = '2026-11-26T06:16:00.000Z'

const expiryEvent = (scheduledAt: string): MarketCalendarEvent => Object.freeze({
  eventKey: `00000000-0000-4000-8000-${scheduledAt.slice(8, 10)}00000000e1`,
  title: 'BTC/ETH 期权月度到期', countryCode: 'GLB', eventType: 'financial-event', importance: 'high',
  scheduledAt, consensus: null, providerPrevious: null, providerActual: null,
  source: 'deribit-options', sourceFeedId: 'deribit-options', sourceObservedAt: observedAt,
  coverage: 'observed-unverified', eventNameKey: 'evt.options-expiry'
} as MarketCalendarEvent)

const periodRow = (expiryDate: string, period: string, currency: string, notionalUsd: number): OptionsExpiryPeriodRow =>
  Object.freeze({
    expiryDate, currency, settlementPeriod: period, expiryAt: `${expiryDate}T08:00:00.000Z`,
    observedAt, openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
    notionalUsd, state: 'available', contracts: 4
  } as OptionsExpiryPeriodRow)

const round: OptionsExpiryRoundSummary = Object.freeze({
  observedAt, totalNotionalUsd: 2_000_000_000, state: 'available', scopeRowCount: 6
})

/** 11-26 只有 day 档、11-27 只有 month 档、12-04 是 week 档（且不在查询月里）。 */
const rows = [
  periodRow('2026-11-26', 'day', 'BTC', 400_000_000),
  periodRow('2026-11-26', 'day', 'ETH', 100_000_000),
  periodRow('2026-11-27', 'month', 'BTC', 700_000_000),
  periodRow('2026-11-27', 'month', 'ETH', 200_000_000),
  periodRow('2026-12-04', 'week', 'BTC', 500_000_000),
  periodRow('2026-12-04', 'week', 'ETH', 100_000_000)
]

function migratedDatabase() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  return storage
}

describe('该问哪几天的到期规模：事件日 ∪ 表里有行的天', () => {
  it('asks the day-only expiry that has no event row', () => {
    const storage = migratedDatabase()
    try {
      writeOptionsExpiryRound(storage.database, rows, round, 'deribit-options')
      const days = optionsExpiryDaysForMonth(storage.database, '2026-11', [expiryEvent('2026-11-27T08:00:00.000Z')])
      // 11-26 只有 day 档、没有事件行：改前这里只会有 11-27。
      expect(days).toEqual(['2026-11-26', '2026-11-27'])
    } finally { storage.close() }
  })

  it('asks a day that has both an event row and table rows exactly once', () => {
    const storage = migratedDatabase()
    try {
      writeOptionsExpiryRound(storage.database, rows, round, 'deribit-options')
      const days = optionsExpiryDaysForMonth(storage.database, '2026-11',
        [expiryEvent('2026-11-27T08:00:00.000Z'), expiryEvent('2026-11-27T08:00:00.000Z')])
      expect(days.filter((day) => day === '2026-11-27')).toHaveLength(1)
      expect(days).toEqual(['2026-11-26', '2026-11-27'])
    } finally { storage.close() }
  })

  it('keeps other months out on both sides', () => {
    const storage = migratedDatabase()
    try {
      writeOptionsExpiryRound(storage.database, rows, round, 'deribit-options')
      const days = optionsExpiryDaysForMonth(storage.database, '2026-12', [expiryEvent('2026-11-27T08:00:00.000Z')])
      // 表里 12-04 在、11-27 那一行属于别的月：只留查询月的天。
      expect(days).toEqual(['2026-12-04'])
    } finally { storage.close() }
  })

  it('falls back to the event days when the expiry table cannot be read', () => {
    // 老库在这张表建起来之前：读不出来就是「这张表给不出天」，事件行照旧撑起页面。
    const database = new DatabaseSync(':memory:')
    try {
      expect(optionsExpiryDaysForMonth(database, '2026-11', [expiryEvent('2026-11-27T08:00:00.000Z')]))
        .toEqual(['2026-11-27'])
    } finally { database.close() }
  })

  /**
   * 端到端那一段：标准月页的 `optionsExpiry` 里，**没有事件行的那一天也在**，而且同一天不出两条。
   */
  it('serves the day-only expiry on the month page, deduplicated', () => {
    const storage = migratedDatabase()
    try {
      writeOptionsExpiryRound(storage.database, rows, round, 'deribit-options')
      const base: CalendarStandardRow = {
        countryCode: 'GLB', metricKey: 'evt.options-expiry', periodKey: '2026-11-27',
        scheduledDate: '2026-11-27', scheduledAt: '2026-11-27T08:00:00.000Z', timePrecision: 'minute',
        status: 'scheduled', valuesJson: '{}', valueState: 'missing', importance: 'high',
        sourceProviderId: 'deribit-options', sourceEventId: 'evt.options-expiry.2026-11-27',
        parserVersion: 'v1', observedAt, firstSeenAt: observedAt
      }
      ensureCalendarStandardTables(storage.database)
      upsertCalendarStandardRow(storage.database, base)
      const asked: (readonly string[])[] = []
      const page = createStandardMonthPageReader({
        database: storage.database,
        resolveTitle: (row) => row.sourceLabel ?? row.metricKey,
        sourceOf: () => 'deribit-options' as const,
        optionsExpiry: (days) => { asked.push(days); return readOptionsExpiryPageEntries(storage.database, days) }
      }).queryMonth({ month: '2026-11', locale: 'zh', asOf: '2026-11-26T06:16:00.000Z' })
      if (page.state !== 'available') throw new Error('expected available')
      expect(asked).toEqual([['2026-11-26', '2026-11-27']])
      const entries = page.optionsExpiry ?? []
      expect(entries.map((entry) => entry.day)).toEqual(['2026-11-26', '2026-11-27'])
      // 11-26 是 day 档、11-27 是 month 档：两天的数都在，档位各自对得上。
      expect(entries[0]).toMatchObject({ state: 'available', series: [{ period: 'day' }] })
      expect(entries[1]).toMatchObject({ state: 'available', series: [{ period: 'month' }] })
      expect(entries[0]?.totalNotionalUsd).toBe(500_000_000)
    } finally { storage.close() }
  })
})
