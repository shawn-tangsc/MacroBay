import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '@capabilities/event-watch'
import { migrateMacroCalendarSchema } from '@capabilities/event-watch'
import type { OptionsExpirySnapshot } from '@capabilities/event-watch'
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
  it('creates the table at migration version 23 (month schedule 24, per-period tables 25, interpretation 29)', () => {
    const storage = database()
    try {
      const versions = (storage.database.prepare('select version from mi_macro_calendar_migrations order by version').all() as { version: number }[])
        .map((row) => row.version)
      // 29 = 解读重生成留历史（主键加 `generation`）；新增迁移必须同时登记到这里。
      expect(versions).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 22, 23, 24, 25, 26, 27, 28, 29])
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

  it('purges an old round of a future expiry date too, not only expired dates', () => {
    const storage = database()
    try {
      writeOptionsExpirySnapshots(storage.database, [
        // 未来到期日的**旧一轮**：只按 `expiry_date` 删永远删不掉它（要等 2027-03 过去），
        // 而读侧只要最新一轮——这就是每小时一轮、一年多累积的那条泄漏。
        snapshot({ expiryDate: '2027-03-26', observedAt: '2026-10-01T00:00:00.000Z' }),
        // 同一个未来到期日的最新一轮：留着。
        snapshot({ expiryDate: '2027-03-26', observedAt: '2026-11-26T02:16:00.000Z' })
      ], 'deribit-options')
      expect(purgeOptionsExpirySnapshots(storage.database, '2026-11-28')).toBe(1)
      const kept = readLatestOptionsExpirySnapshots(storage.database, ['2027-03-26'])
      expect(kept).toHaveLength(1)
      expect(kept[0]?.observedAt).toBe('2026-11-26T02:16:00.000Z')
    } finally { storage.close() }
  })
})
