import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import type { OptionsExpirySnapshot } from './optionsExpiryAggregator'
import {
  purgeOptionsExpirySnapshots,
  readLatestOptionsExpirySnapshots,
  writeOptionsExpirySnapshots
} from './optionsExpirySnapshotStore'

const snapshot = (overrides: Partial<OptionsExpirySnapshot> = {}): OptionsExpirySnapshot => Object.freeze({
  expiryDate: '2026-11-27', currency: 'BTC', observedAt: '2026-11-25T19:00:00.000Z',
  openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
})

function database() {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  return storage
}

describe('options expiry snapshot storage', () => {
  it('creates the table at migration version 23 (month schedule 24, per-period tables 25)', () => {
    const storage = database()
    try {
      const versions = (storage.database.prepare('select version from mi_macro_calendar_migrations order by version').all() as { version: number }[])
        .map((row) => row.version)
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 22, 23, 24, 25])
      // 24 = 源日程表（源优先、规则兜底）：一个月一行，和快照表是两件事。
      expect(storage.database.prepare("select count(*) n from sqlite_schema where type='table' and name='mi_options_expiry_month_schedule'").get())
        .toEqual({ n: 1 })
      expect(storage.database.prepare("select count(*) n from sqlite_schema where type='table' and name='mi_options_expiry_snapshots'").get())
        .toEqual({ n: 1 })
    } finally { storage.close() }
  })

  it('keeps one row per round and reads the newest per expiry and currency', () => {
    const storage = database()
    try {
      writeOptionsExpirySnapshots(storage.database, [
        snapshot(),
        snapshot({ observedAt: '2026-11-26T19:00:00.000Z', notionalUsd: 7_000_000, openInterestCalls: 45, openInterestPuts: 55 }),
        snapshot({ currency: 'ETH', notionalUsd: 500_000 })
      ], 'deribit-options')
      const latest = readLatestOptionsExpirySnapshots(storage.database, ['2026-11-27'])
      expect(latest).toHaveLength(2)
      const btc = latest.find((row) => row.currency === 'BTC')
      // 最新那一轮：规模与占比一起变（同快照）。
      expect(btc).toMatchObject({ notionalUsd: 7_000_000, openInterestCalls: 45, openInterestPuts: 55 })
      expect(latest.find((row) => row.currency === 'ETH')?.notionalUsd).toBe(500_000)
    } finally { storage.close() }
  })

  it('upserts the same (date, currency, instant) instead of duplicating it', () => {
    const storage = database()
    try {
      writeOptionsExpirySnapshots(storage.database, [snapshot()], 'deribit-options')
      writeOptionsExpirySnapshots(storage.database, [snapshot({ notionalUsd: 6_500_000 })], 'deribit-options')
      const rows = storage.database.prepare('select count(*) n from mi_options_expiry_snapshots').get()
      expect(rows).toEqual({ n: 1 })
      expect(readLatestOptionsExpirySnapshots(storage.database, ['2026-11-27'])[0]?.notionalUsd).toBe(6_500_000)
    } finally { storage.close() }
  })

  it('answers empty — never zero — when there is no snapshot for that expiry', () => {
    const storage = database()
    try {
      expect(readLatestOptionsExpirySnapshots(storage.database, ['2026-12-25'])).toEqual([])
      expect(readLatestOptionsExpirySnapshots(storage.database, [])).toEqual([])
    } finally { storage.close() }
  })

  it('drops an unpriced round as a stated state, not as a zero total', () => {
    const storage = database()
    try {
      writeOptionsExpirySnapshots(storage.database, [snapshot({ notionalUsd: null, state: 'missing-underlying-price' })], 'deribit-options')
      const [row] = readLatestOptionsExpirySnapshots(storage.database, ['2026-11-27'])
      expect(row?.notionalUsd).toBeNull()
      expect(row?.state).toBe('missing-underlying-price')
    } finally { storage.close() }
  })

  it('purges only expiries older than 30 days', () => {
    const storage = database()
    try {
      writeOptionsExpirySnapshots(storage.database, [
        snapshot({ expiryDate: '2026-10-27' }),
        snapshot({ expiryDate: '2026-11-27' })
      ], 'deribit-options')
      expect(purgeOptionsExpirySnapshots(storage.database, '2026-11-28')).toBe(1)
      expect(readLatestOptionsExpirySnapshots(storage.database, ['2026-10-27'])).toEqual([])
      expect(readLatestOptionsExpirySnapshots(storage.database, ['2026-11-27'])).toHaveLength(1)
    } finally { storage.close() }
  })
})
