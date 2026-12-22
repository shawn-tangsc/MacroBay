import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import type { OptionsExpiryPeriodRow, OptionsExpiryRoundSummary } from '@capabilities/event-watch'
import {
  purgeOptionsExpiryDays,
  readOptionsExpiryDayRows,
  readOptionsExpiryRounds,
  writeOptionsExpiryRound
} from '@capabilities/event-watch'

/**
 * 新表（v25）四条硬规矩：一轮一事务、同轮幂等、分母只存一份、清理两条谓词。
 * 「没有行 = 读不到」也是判据之一：不许写 0 行占位。
 */
const row = (overrides: Partial<OptionsExpiryPeriodRow> = {}): OptionsExpiryPeriodRow => Object.freeze({
  expiryDate: '2026-11-27', currency: 'BTC', settlementPeriod: 'month',
  expiryAt: '2026-11-27T08:00:00.000Z', observedAt: '2026-11-26T02:16:00.000Z',
  notionalUsd: 7_540_000_000, openInterestTotal: 120, openInterestCalls: 72, openInterestPuts: 48,
  state: 'available', contracts: 116, ...overrides
}) as OptionsExpiryPeriodRow
const round = (overrides: Partial<OptionsExpiryRoundSummary> = {}): OptionsExpiryRoundSummary => Object.freeze({
  observedAt: '2026-11-26T02:16:00.000Z', totalNotionalUsd: 30_500_000_000,
  state: 'available', scopeRowCount: 2, ...overrides
}) as OptionsExpiryRoundSummary

function database() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  return storage
}

const countRows = (storage: ReturnType<typeof database>, table: string): number =>
  (storage.database.prepare(`select count(*) n from ${table}`).get() as { n: number }).n

describe('options expiry days store (v25)', () => {
  it('creates both tables at migration 25', () => {
    const storage = database()
    try {
      const versions = (storage.database.prepare('select version from mi_macro_calendar_migrations order by version').all() as { version: number }[])
        .map((entry) => entry.version)
      expect(versions).toContain(25)
      expect(storage.database.prepare("select count(*) n from sqlite_schema where type='table' and name='mi_options_expiry_days'").get())
        .toEqual({ n: 1 })
      expect(storage.database.prepare("select count(*) n from sqlite_schema where type='table' and name='mi_options_expiry_rounds'").get())
        .toEqual({ n: 1 })
    } finally { storage.close() }
  })

  it('writes a whole round and rewrites it without adding rows', () => {
    const storage = database()
    try {
      const rows = [row(), row({ currency: 'ETH', notionalUsd: 620_000_000 })]
      writeOptionsExpiryRound(storage.database, rows, round(), 'deribit-options')
      expect(countRows(storage, 'mi_options_expiry_days')).toBe(2)
      // 同轮重跑：幂等，不加行。
      writeOptionsExpiryRound(storage.database, rows, round(), 'deribit-options')
      expect(countRows(storage, 'mi_options_expiry_days')).toBe(2)
      expect(countRows(storage, 'mi_options_expiry_rounds')).toBe(1)
      expect(readOptionsExpiryRounds(storage.database, [round().observedAt], 'deribit-options')[0]!.totalNotionalUsd)
        .toBe(30_500_000_000)
    } finally { storage.close() }
  })

  it('rolls the whole round back when one row cannot be written', () => {
    const storage = database()
    try {
      const broken = row({ missingCause: 'bogus' as never })
      expect(() => writeOptionsExpiryRound(storage.database, [row(), broken], round(), 'deribit-options')).toThrow()
      // 半轮不许落库：一行都没有，分母那一行也没有。
      expect(countRows(storage, 'mi_options_expiry_days')).toBe(0)
      expect(countRows(storage, 'mi_options_expiry_rounds')).toBe(0)
    } finally { storage.close() }
  })

  it('reads only the newest round of each day and currency', () => {
    const storage = database()
    try {
      writeOptionsExpiryRound(storage.database,
        [row({ observedAt: '2026-11-26T02:16:00.000Z', notionalUsd: 100 })], round(), 'deribit-options')
      writeOptionsExpiryRound(storage.database,
        [row({ observedAt: '2026-11-26T03:16:00.000Z', notionalUsd: 200 })],
        round({ observedAt: '2026-11-26T03:16:00.000Z' }), 'deribit-options')
      const rows = readOptionsExpiryDayRows(storage.database, ['2026-11-27'])
      expect(rows).toHaveLength(1)
      expect(rows[0]!.notionalUsd).toBe(200)
      expect(rows[0]!.observedAt).toBe('2026-11-26T03:16:00.000Z')
    } finally { storage.close() }
  })

  it('purges by observed_at and by expiry_date, not by expiry_date alone', () => {
    const storage = database()
    try {
      // 旧轮：observed_at 太老 → 删。
      writeOptionsExpiryRound(storage.database,
        [row({ observedAt: '2026-10-01T00:00:00.000Z', expiryDate: '2027-03-26' })],
        round({ observedAt: '2026-10-01T00:00:00.000Z' }), 'deribit-options')
      // 未来到期日但本轮很近 → 留（按 expiry_date 删会把它误删或永不删，两种都错）。
      writeOptionsExpiryRound(storage.database,
        [row({ observedAt: '2026-11-25T00:00:00.000Z', expiryDate: '2027-03-26' })],
        round({ observedAt: '2026-11-25T00:00:00.000Z' }), 'deribit-options')
      // 过了很久的到期日 → 删。
      writeOptionsExpiryRound(storage.database,
        [row({ observedAt: '2026-11-25T00:00:00.000Z', expiryDate: '2026-01-02' })],
        round({ observedAt: '2026-11-25T00:00:00.000Z' }), 'deribit-options')
      purgeOptionsExpiryDays(storage.database, '2026-11-26')
      const kept = readOptionsExpiryDayRows(storage.database, ['2027-03-26', '2026-01-02'])
      // 未来到期日 + 本轮很近 → 留；过了很久的到期日 → 删；太老的轮 → 连它一起删。
      expect(kept.map((entry) => entry.expiryDate)).toEqual(['2027-03-26'])
      expect(readOptionsExpiryRounds(storage.database, ['2026-10-01T00:00:00.000Z'], 'deribit-options')).toHaveLength(0)
    } finally { storage.close() }
  })
})
