import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { writeOptionsExpiryRound } from './optionsExpiryDaysStore'
import type { OptionsExpiryPeriodRow, OptionsExpiryRoundSummary } from './optionsExpiryAggregator'
import { readOptionsExpiryPageEntries } from './optionsExpiryPageRead'

const DAY = '2026-12-25'
const observedAt = '2026-12-20T08:00:00.000Z'

const row = (overrides: Partial<OptionsExpiryPeriodRow> = {}): OptionsExpiryPeriodRow => Object.freeze({
  expiryDate: DAY, currency: 'BTC', settlementPeriod: 'month', expiryAt: `${DAY}T08:00:00.000Z`,
  observedAt, openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
} as OptionsExpiryPeriodRow)

const round = (overrides: Partial<OptionsExpiryRoundSummary> = {}): OptionsExpiryRoundSummary => Object.freeze({
  observedAt, totalNotionalUsd: 30_000_000, state: 'available', scopeRowCount: 2, ...overrides
} as OptionsExpiryRoundSummary)

function database(rows: readonly OptionsExpiryPeriodRow[], roundSummary: OptionsExpiryRoundSummary | undefined = round()) {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  if (rows.length > 0) {
    writeOptionsExpiryRound(storage.database, rows,
      roundSummary === undefined ? undefined : { ...roundSummary, scopeRowCount: roundSummary.scopeRowCount },
      'deribit-options')
  }
  return storage
}

describe('options expiry page entries on the per-period table (R46 §2–§7)', () => {
  it('answers "not collected" while both tables have never seen a row', () => {
    const storage = database([])
    try {
      expect(readOptionsExpiryPageEntries(storage.database, [DAY])).toEqual([{ day: DAY, state: 'not-collected' }])
    } finally { storage.close() }
  })

  it('sums the day, both legs, and the day total from one round', () => {
    const storage = database([
      row(),
      row({ currency: 'ETH', openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40, notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('available')
      expect(entry?.snapshotAt).toBe(observedAt)
      expect(entry?.btc).toMatchObject({ notionalUsd: 6_000_000 })
      // 占比由 Σcalls / Σoi_total 现算，不读存量占比。
      expect(entry?.btc?.callShare).toBeCloseTo(0.4, 10)
      expect(entry?.btc?.putShare).toBeCloseTo(0.6, 10)
      expect(entry?.eth?.callShare).toBeCloseTo(0.2, 10)
      expect(entry?.totalNotionalUsd).toBe(6_500_000)
    } finally { storage.close() }
  })

  it('never turns one leg into the total', () => {
    const storage = database([row()])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      expect(entry?.btc?.notionalUsd).toBe(6_000_000)
      expect(entry?.eth).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('says "not provided" when a leg lacks the underlying price', () => {
    const storage = database([
      row(),
      row({ currency: 'ETH', state: 'missing-underlying-price', notionalUsd: null, openInterestTotal: null,
        openInterestCalls: null, openInterestPuts: null })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('missing-underlying-price')
      expect(entry?.btc?.notionalUsd).toBe(6_000_000)
      expect(entry?.eth).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('gives every period its own figure, combined across currencies, with period unique', () => {
    const storage = database([
      row(),
      row({ currency: 'ETH', notionalUsd: 500_000 }),
      row({ settlementPeriod: 'week', notionalUsd: 1_000_000 }),
      row({ currency: 'ETH', settlementPeriod: 'week', notionalUsd: 100_000 })
    ], round({ scopeRowCount: 4 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.series?.map((item) => item.period)).toEqual(['month', 'week'])
      expect(entry?.series?.[0]).toMatchObject({ state: 'available', notionalUsd: 6_500_000 })
      expect(entry?.series?.[1]).toMatchObject({ state: 'available', notionalUsd: 1_100_000 })
      const sum = (entry?.series ?? []).reduce((total, item) => total + (item.notionalUsd ?? 0), 0)
      expect(Math.abs(sum - (entry?.totalNotionalUsd ?? 0))).toBeLessThanOrEqual(1)
    } finally { storage.close() }
  })

  it('judges significance against the chain-wide denominator of that round', () => {
    const storage = database([row(), row({ currency: 'ETH', notionalUsd: 500_000 })],
      round({ totalNotionalUsd: 30_000_000, scopeRowCount: 2 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      // 6.5M / 30M = 21.7% ≥ 10%，且是当月唯一一天 → important。
      expect(entry?.significance).toBe('important')
    } finally { storage.close() }
  })

  it('says uncomputable when that round has no denominator, instead of "not important"', () => {
    const storage = database([row(), row({ currency: 'ETH', notionalUsd: 500_000 })],
      round({ totalNotionalUsd: null, state: 'missing-underlying-price', scopeRowCount: 2 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('available')
      expect(entry?.significance).toBe('uncomputable')
    } finally { storage.close() }
  })

  it('never shows a stored round as this round after a failed fetch (future expiries only)', () => {
    const future = '2099-12-25'
    const storage = database([
      row({ expiryDate: future, expiryAt: `${future}T08:00:00.000Z` }),
      row({ expiryDate: future, expiryAt: `${future}T08:00:00.000Z`, currency: 'ETH', notionalUsd: 500_000 })
    ], round({ scopeRowCount: 2 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [future], {
        enabled: true, lastFailureCode: 'connection-unavailable'
      })
      expect(entry?.state).toBe('unreadable')
      expect(entry?.btc).toBeUndefined()
    } finally { storage.close() }
  })

  it('keeps a past day readable after a failed fetch', () => {
    const past = '2020-01-31'
    const storage = database([
      row({ expiryDate: past, expiryAt: `${past}T08:00:00.000Z` }),
      row({ expiryDate: past, expiryAt: `${past}T08:00:00.000Z`, currency: 'ETH', notionalUsd: 500_000 })
    ], round({ scopeRowCount: 2 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [past], {
        enabled: true, lastFailureCode: 'connection-unavailable'
      })
      // 已经过去的到期日按它自己那一轮照常出数。
      expect(entry?.state).toBe('available')
    } finally { storage.close() }
  })

  it('treats a disabled source as "not collected", never as unreadable', () => {
    const storage = database([row()])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY], { enabled: false })
      expect(entry).toEqual({ day: DAY, state: 'not-collected' })
    } finally { storage.close() }
  })

  it('does not fall back to an older round for a leg missing in this one', () => {
    const older = '2026-12-19T08:00:00.000Z'
    const storage = database([
      row({ observedAt: older, currency: 'ETH', notionalUsd: 700_000 }),
      row({ currency: 'ETH', state: 'missing-underlying-price', notionalUsd: null, openInterestTotal: null,
        openInterestCalls: null, openInterestPuts: null }),
      row()
    ], round({ scopeRowCount: 3 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.eth).toBeUndefined()
      expect(entry?.snapshotAt).toBe(observedAt)
      expect(entry?.state).toBe('missing-underlying-price')
    } finally { storage.close() }
  })
})
