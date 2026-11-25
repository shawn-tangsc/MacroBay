import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import type { OptionsExpirySnapshot } from './optionsExpiryAggregator'
import { readOptionsExpiryPageEntries } from './optionsExpiryPageRead'
import { writeOptionsExpirySnapshots } from './optionsExpirySnapshotStore'

const DAY = '2026-12-25'
const observedAt = '2026-12-20T08:00:00.000Z'

const snapshot = (overrides: Partial<OptionsExpirySnapshot> = {}): OptionsExpirySnapshot => Object.freeze({
  expiryDate: DAY, currency: 'BTC', observedAt,
  openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
})

function database(rows: readonly OptionsExpirySnapshot[]) {
  const storage = createMacroCalendarSqlite(':memory:')
  migrateMacroCalendarSchema(storage.database)
  if (rows.length > 0) writeOptionsExpirySnapshots(storage.database, rows, 'deribit-options')
  return storage
}

describe('options expiry page entries (R46 §6)', () => {
  it('answers "not collected" while the table has never seen a snapshot', () => {
    const storage = database([])
    try {
      expect(readOptionsExpiryPageEntries(storage.database, [DAY])).toEqual([{ day: DAY, state: 'not-collected' }])
    } finally { storage.close() }
  })

  it('joins both legs from one round and derives the total and the call/put split', () => {
    const storage = database([
      snapshot(),
      snapshot({ currency: 'ETH', openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40, notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('available')
      expect(entry?.snapshotAt).toBe(observedAt)
      expect(entry?.btc).toMatchObject({ notionalUsd: 6_000_000 })
      expect(entry?.btc?.callShare).toBeCloseTo(0.4, 10)
      expect(entry?.btc?.putShare).toBeCloseTo(0.6, 10)
      expect(entry?.eth?.callShare).toBeCloseTo(0.2, 10)
      expect(entry?.totalNotionalUsd).toBe(6_500_000)
    } finally { storage.close() }
  })

  it('never turns one leg into the total: a missing leg leaves the total absent', () => {
    const storage = database([snapshot()])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      // 详情允许一条有数一条缺——但合计位必须是空的。
      expect(entry?.btc?.notionalUsd).toBe(6_000_000)
      expect(entry?.eth).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('refuses to sum two rounds that were not read together', () => {
    const storage = database([
      snapshot(),
      snapshot({ currency: 'ETH', observedAt: '2026-12-20T09:00:00.000Z', notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      expect(entry?.totalNotionalUsd).toBeUndefined()
      // 本轮 = 该天两腿里最晚的 observed_at。早一轮那条腿必须丢掉：
      // 留着它等于用 ETH 的时刻给 BTC 的旧数背书。
      expect(entry?.snapshotAt).toBe('2026-12-20T09:00:00.000Z')
      expect(entry?.eth?.notionalUsd).toBe(500_000)
      expect(entry?.btc).toBeUndefined()
    } finally { storage.close() }
  })

  it('does not carry a missing-price leg from an older round into the latest one', () => {
    const storage = database([
      // 08:00 那轮 BTC 缺标的价；09:00 那轮 ETH 有数。缺价是**那一轮**的事实，不许贴到这一轮上。
      snapshot({ notionalUsd: null, state: 'missing-underlying-price' }),
      snapshot({ currency: 'ETH', observedAt: '2026-12-20T09:00:00.000Z', notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      expect(entry?.snapshotAt).toBe('2026-12-20T09:00:00.000Z')
      expect(entry?.eth?.notionalUsd).toBe(500_000)
      expect(entry?.btc).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('does not let one leg stand in for the total when the other leg has no number', () => {
    const storage = database([
      // 同一轮里 BTC 那一行是「有档位、没金额」（库里的行不由我们假造，读到什么就用什么）。
      snapshot({ notionalUsd: null }),
      snapshot({ currency: 'ETH', notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      expect(entry?.snapshotAt).toBe(observedAt)
      expect(entry?.totalNotionalUsd).toBeUndefined()
      expect(entry?.btc).toBeUndefined()
      expect(entry?.eth?.notionalUsd).toBe(500_000)
    } finally { storage.close() }
  })

  it('says "not provided" when a leg has OI but no underlying price', () => {
    const storage = database([
      snapshot({ notionalUsd: null, state: 'missing-underlying-price' }),
      snapshot({ currency: 'ETH', notionalUsd: 500_000 })
    ])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('missing-underlying-price')
      expect(entry?.btc).toBeUndefined()
      expect(entry?.eth?.notionalUsd).toBe(500_000)
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  /**
   * **库里有一行 ≠ 这一轮有数**（架构师 2026-11-25 阻断 1）：采集停了两周，最后一行还在，
   * 页面照旧 `available` 带金额，读者看到的是「现在 $1.2B」。所以源状态进这个读口：
   * 关掉 → 未接入；最近一轮失败 → 暂时读不到；**两种情况都不许出现任何金额**。
   */
  it('never shows a stored snapshot as this round once the source is off', () => {
    const storage = database([snapshot()])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY], { enabled: false })
      expect(entry).toEqual({ day: DAY, state: 'not-collected' })
      expect(entry?.btc).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('never shows a stored snapshot as this round after a failed round', () => {
    const storage = database([snapshot()])
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY],
        { enabled: true, lastFailureCode: 'connection-unavailable' })
      expect(entry).toEqual({ day: DAY, state: 'unreadable' })
      expect(entry?.btc).toBeUndefined()
      expect(entry?.eth).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
    } finally { storage.close() }
  })

  it('calls a day with no snapshot "unreadable" once the source has collected before', () => {
    const storage = database([snapshot({ expiryDate: '2026-11-27' })])
    try {
      expect(readOptionsExpiryPageEntries(storage.database, [DAY])).toEqual([{ day: DAY, state: 'unreadable' }])
    } finally { storage.close() }
  })
})
