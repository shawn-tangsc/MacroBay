import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it } from 'vitest'

import { readFileSync } from 'node:fs'

import { createOptionExpiryDayListReader, latestOptionsExpiryRoundAt } from './calendarOptionExpiryDayList'

/**
 * 期权到期当日列表（架构师 2026-12-04 仲裁 + 用户 12-03 23:4x 口径）。
 *
 * 三件必须钉住：**最近一轮**（不是随便一轮）、**行数必须等于 scope_row_count**（半轮不算）、
 * **不看月格门槛**（当日列表里有就播）。
 */
const NOW = '2026-12-17T12:00:00.000Z'
const SP = 'deribit-options'

function database(rounds: ReadonlyArray<{ at: string; scopeRowCount: number }>,
  rows: ReadonlyArray<{ at: string; day: string; notional?: number | null }>): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec(`create table if not exists mi_options_expiry_rounds (observed_at text not null,
    total_notional_usd real, state text not null, scope_row_count integer not null,
    source_provider_id text not null)`)
  db.exec(`create table if not exists mi_options_expiry_days (expiry_date text not null, currency text not null,
    settlement_period text not null, expiry_at text not null, observed_at text not null, source_provider_id text not null,
    notional_usd real, open_interest_total real, open_interest_calls real, open_interest_puts real,
    state text not null, missing_cause text, contract_count integer)`)
  for (const round of rounds) {
    db.prepare(`insert into mi_options_expiry_rounds values (?, ?, 'available', ?, ?)`)
      .run(round.at, 1000, round.scopeRowCount, SP)
  }
  for (const row of rows) {
    db.prepare(`insert into mi_options_expiry_days values (?, 'BTC', 'month', ?, ?, ?, ?, 100, 60, 40, 'available', null, 10)`)
      .run(row.day, `${row.day}T08:00:00.000Z`, row.at, SP, row.notional ?? 1)
  }
  return db
}

describe('期权到期当日列表：最近一轮', () => {
  it('取 max(observed_at) 那一轮：旧轮里有的日子不算', () => {
    const db = database(
      [{ at: '2026-12-16T00:00:00.000Z', scopeRowCount: 2 }, { at: '2026-12-17T06:00:00.000Z', scopeRowCount: 1 }],
      [{ at: '2026-12-16T00:00:00.000Z', day: '2026-12-18' }, { at: '2026-12-17T06:00:00.000Z', day: '2026-12-25' }]
    )
    expect(latestOptionsExpiryRoundAt(db, SP)).toBe('2026-12-17T06:00:00.000Z')
    const read = createOptionExpiryDayListReader({ database: db, now: () => NOW })
    // 旧轮说 12-18 有，但最近一轮没有 → 不列。
    expect(read('2026-12-18')).toEqual({ state: 'not-listed' })
    expect(read('2026-12-25')).toMatchObject({ state: 'listed' })
  })

  it('行数不等于 scope_row_count → unavailable（半轮不算「不过线」）', () => {
    const db = database([{ at: '2026-12-17T06:00:00.000Z', scopeRowCount: 3 }],
      [{ at: '2026-12-17T06:00:00.000Z', day: '2026-12-25' }])
    expect(createOptionExpiryDayListReader({ database: db, now: () => NOW })('2026-12-25'))
      .toEqual({ state: 'unavailable', reason: 'round-incomplete' })
  })

  it('一轮超过 24 小时没更新 → unavailable，不拿旧轮当今天的列表', () => {
    const db = database([{ at: '2026-12-15T00:00:00.000Z', scopeRowCount: 1 }],
      [{ at: '2026-12-15T00:00:00.000Z', day: '2026-12-25' }])
    expect(createOptionExpiryDayListReader({ database: db, now: () => NOW })('2026-12-25'))
      .toEqual({ state: 'unavailable', reason: 'round-stale' })
  })

  it('没有轮 → unavailable（读不到，不是没有到期）', () => {
    const db = database([], [])
    expect(createOptionExpiryDayListReader({ database: db, now: () => NOW })('2026-12-25'))
      .toEqual({ state: 'unavailable', reason: 'no-round' })
  })

  it('当日列表里有就列，**不看**月格那道门槛（名义额再小也算）', () => {
    // 这一条钉的是两处判据分开：播报只认「这一天在不在列表」，月格才看当月最大 / ≥10%。
    const db = database([{ at: '2026-12-17T06:00:00.000Z', scopeRowCount: 2 }], [
      { at: '2026-12-17T06:00:00.000Z', day: '2026-12-25', notional: 999999 },
      { at: '2026-12-17T06:00:00.000Z', day: '2026-12-26', notional: 1 }
    ])
    const read = createOptionExpiryDayListReader({ database: db, now: () => NOW })
    expect(read('2026-12-25')).toMatchObject({ state: 'listed' })
    expect(read('2026-12-26')).toMatchObject({ state: 'listed' })
  })

describe('两处判据各一条：播报不借月格门槛', () => {
  it('播报读口不 import 月格那道 significance 判据（借了就把两份判据合成一份）', () => {
    const source = readFileSync(
      'products/market-intelligence/service/intelligence/macro-calendar/calendarOptionExpiryDayList.ts', 'utf8')
    // 只读它自己那两件事：最近一轮 + 行数完整。月格门槛由 optionsExpirySignificance 独占。
    expect(source).not.toContain('significanceForRound')
    expect(source).not.toContain('optionsExpirySignificance')
  })
})
})
