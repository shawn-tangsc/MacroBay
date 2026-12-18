import { describe, expect, it } from 'vitest'

import { createMacroCalendarSqlite } from '../macroCalendarSqlite'
import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { writeOptionsExpiryRound } from '@capabilities/event-watch'
import type { OptionsExpiryPeriodRow, OptionsExpiryRoundSummary } from '@capabilities/event-watch'
import { readOptionsExpiryPageEntries } from '@capabilities/event-watch'

const DAY = '2026-12-25'
const observedAt = '2026-12-20T08:00:00.000Z'

const row = (overrides: Partial<OptionsExpiryPeriodRow> = {}): OptionsExpiryPeriodRow => Object.freeze({
  expiryDate: DAY, currency: 'BTC', settlementPeriod: 'month', expiryAt: `${DAY}T08:00:00.000Z`,
  observedAt, openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60,
  notionalUsd: 6_000_000, state: 'available', contracts: 4, ...overrides
} as OptionsExpiryPeriodRow)

/** 一档的金额与两条腿（只在「有数」那一支才有）：两种契约形状都能编译，用例不必各写一份收窄。 */
const figureOf = (item: { state: string; notionalUsd?: number }): number | undefined =>
  item.state === 'available' ? item.notionalUsd : undefined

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

  /**
   * **一天几档，就读出几档**（用户 2026-11-26「日/周还是要采进来」）：`series` 按档给数，
   * 当日合计 = 各档相加（先按币种合并两腿，再把各档加进那一天）。
   */
  it('reads one series row per expiry tier, and the day total is their sum', () => {
    const storage = database([
      row({ settlementPeriod: 'month', notionalUsd: 6_000_000, openInterestTotal: 100, openInterestCalls: 40, openInterestPuts: 60 }),
      row({ settlementPeriod: 'week', expiryAt: '2026-12-18T08:00:00.000Z', notionalUsd: 3_000_000, openInterestTotal: 50, openInterestCalls: 20, openInterestPuts: 30 }),
      row({ settlementPeriod: 'day', expiryAt: '2026-12-24T08:00:00.000Z', notionalUsd: 1_000_000, openInterestTotal: 20, openInterestCalls: 10, openInterestPuts: 10 }),
      row({ currency: 'ETH', settlementPeriod: 'month', notionalUsd: 500_000, openInterestTotal: 50, openInterestCalls: 10, openInterestPuts: 40 }),
      // 每一档两腿都在（一档只有一条腿时整档不出数，那是 fail-closed 的口径）。
      row({ currency: 'ETH', settlementPeriod: 'week', expiryAt: '2026-12-18T08:00:00.000Z', notionalUsd: 300_000, openInterestTotal: 30, openInterestCalls: 12, openInterestPuts: 18 }),
      row({ currency: 'ETH', settlementPeriod: 'day', expiryAt: '2026-12-24T08:00:00.000Z', notionalUsd: 150_000, openInterestTotal: 15, openInterestCalls: 8, openInterestPuts: 7 })
    ], round({ totalNotionalUsd: 10_950_000, scopeRowCount: 6 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('available')
      // 每档一个数：月档是两币合并（6M + 0.5M），周/日各一档。
      // 顺序按各档的到期瞬时（契约那个序），不是档位大小：周 12-18 → 日 12-24 → 月 12-25。
      expect(entry?.series?.map((item) => ({ p: item.period, n: figureOf(item) }))).toEqual([
        { p: 'week', n: 3_300_000 },
        { p: 'day', n: 1_150_000 },
        { p: 'month', n: 6_500_000 }
      ])
      // 合计 = 各档之和；两腿也各自把它们加进去（BTC 6M+3M+1M，ETH 0.5M）。
      expect(entry?.totalNotionalUsd).toBe(10_950_000)
      expect(entry?.btc?.notionalUsd).toBe(10_000_000)
      expect(entry?.eth?.notionalUsd).toBe(950_000)
      const seriesSum = (entry?.series ?? []).reduce((total, item) => total + (figureOf(item) ?? 0), 0)
      expect(seriesSum).toBe(entry?.totalNotionalUsd)
    } finally { storage.close() }
  })

  /**
   * **每一档也按币种拆开**（Chief 2026-11-26：读者点开某一档要看的是那一档里 BTC、ETH 各自的数
   * 与看涨看跌，不是把两币加在一起）。两条腿之和必须等于这一档合并的数，否则同一档两个口径。
   */
  it('splits each period into its BTC and ETH legs, and the legs add up to the period figure', () => {
    const storage = database([
      row({ settlementPeriod: 'week', expiryAt: '2026-12-18T08:00:00.000Z', notionalUsd: 3_000_000,
        openInterestTotal: 50, openInterestCalls: 20, openInterestPuts: 30 }),
      row({ currency: 'ETH', settlementPeriod: 'week', expiryAt: '2026-12-18T08:00:00.000Z',
        notionalUsd: 300_000, openInterestTotal: 30, openInterestCalls: 12, openInterestPuts: 18 })
    ], round({ totalNotionalUsd: 3_300_000, scopeRowCount: 2 }))
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      const week = entry?.series?.find((item) => item.period === 'week')
      if (week?.state !== 'available') throw new Error('expected an available week tier')
      expect(week.notionalUsd).toBe(3_300_000)
      expect(week.btc?.notionalUsd).toBe(3_000_000)
      expect(week.eth?.notionalUsd).toBe(300_000)
      // 占比各自现算：BTC 20/50，ETH 12/30。
      expect(week.btc?.callShare).toBeCloseTo(0.4, 10)
      expect(week.eth?.callShare).toBeCloseTo(0.4, 10)
      expect((week.btc?.notionalUsd ?? 0) + (week.eth?.notionalUsd ?? 0)).toBe(week.notionalUsd)
    } finally { storage.close() }
  })

  /**
   * **混轮**（架构师 2026-11-26 保留 ③）：同一天抓了两次，旧轮有 BTC、新轮只剩 ETH。
   *
   * 按天取「它自己那一轮」＝两腿里最晚的那个 `observed_at`（这里就是新轮）。于是这一天里 BTC
   * 已经不在：**读作「暂时读不到」，绝不把旧轮的 BTC 与新轮的 ETH 拼成一个看起来完整的数**——
   * 拼出来的一档没有任何来源支持它，读者却会当成那一轮的真相。`series` 那一支同样只给词、不给数。
   */
  it('never stitches two rounds together to make a day look complete', () => {
    const older = '2026-12-19T08:00:00.000Z'
    const storage = createMacroCalendarSqlite(':memory:')
    migrateMacroCalendarSchema(storage.database)
    // 旧轮：只有 BTC 一档（它自己的合计也只是一条腿）。
    writeOptionsExpiryRound(storage.database, [row({ observedAt: older })],
      { observedAt: older, totalNotionalUsd: 6_000_000, state: 'available', scopeRowCount: 1 }, 'deribit-options')
    // 新轮：只有 ETH（BTC 这一轮没抓到）。
    writeOptionsExpiryRound(storage.database,
      [row({ currency: 'ETH', openInterestTotal: 50, notionalUsd: 500_000 })],
      { observedAt, totalNotionalUsd: 500_000, state: 'available', scopeRowCount: 1 }, 'deribit-options')
    try {
      const [entry] = readOptionsExpiryPageEntries(storage.database, [DAY])
      expect(entry?.state).toBe('unreadable')
      // 旧轮那个 6,000,000 不许出现在这一天里：它属于上一轮，不能拿来补这一轮缺的那条腿。
      expect(entry?.btc).toBeUndefined()
      expect(entry?.totalNotionalUsd).toBeUndefined()
      expect(entry?.eth?.notionalUsd).toBe(500_000)
      // 这一档在两币不齐时只给词：一个数都不出（拿 ETH 顶整档更坏）。
      expect(entry?.series).toEqual([
        { period: 'month', scheduledAt: `${DAY}T08:00:00.000Z`, state: 'missing-underlying-price' }
      ])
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
      const sum = (entry?.series ?? []).reduce((total, item) => total + (figureOf(item) ?? 0), 0)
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

  it('never shows a stored round as this round after a failed retrieval (future expiries only)', () => {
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
