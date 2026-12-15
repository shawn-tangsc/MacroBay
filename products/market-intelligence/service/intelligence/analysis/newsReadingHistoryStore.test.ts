import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'

import { openSqliteDatabase } from '@platform/storage/sqlite/openSqliteDatabase'

import { createNewsReadingHistoryLookup } from './newsReadingHistoryStore'

/**
 * 历史库读口（用户 2026-12-14 批）：按「来源 + 指标 + 标的」在当前观测时刻**之前**取最近一条。
 *
 * 守四件能反向变红的事：
 * 1. 资金费率从 `funding_rate_history` 取到 8 小时前那一档（不是现值那条、不是更早的）；
 * 2. 持仓从 `perpetual_positioning_15m` 取到 15 分钟前那一档；
 * 3. 表里没有 / 文件不在 / 标的不认识 → `undefined`，**不抛、不建库**；
 * 4. 观测时刻等于现值的不算上一期（严格更早）。
 */

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const HOUR = 3_600_000

function seedFunding(dir: string): void {
  const db = openSqliteDatabase(join(dir, 'funding-rate-history.sqlite'))
  db.exec("create table funding_rate_history (asset text not null, funding_time_ms integer not null, rate_percent real not null, collected_at text not null, primary key (asset, funding_time_ms))")
  const insert = db.prepare('insert into funding_rate_history values (?,?,?,?)')
  insert.run('btc', Date.parse('2026-12-13T08:00:00.000Z'), 0.002353, '2026-12-13T08:00:54.422Z')
  insert.run('btc', Date.parse('2026-12-13T16:00:00.000Z'), -0.001782, '2026-12-13T16:00:00.100Z')
  insert.run('eth', Date.parse('2026-12-13T08:00:00.000Z'), 0.000249, '2026-12-13T08:00:54.422Z')
  db.close()
}

function seedPositioning(dir: string): void {
  const db = openSqliteDatabase(join(dir, 'perpetual-positioning.sqlite'))
  db.exec('create table perpetual_positioning_15m (asset text not null, observed_ms integer not null, notional_usd real not null, volume_base real, close_price real, collected_at text not null, primary key (asset, observed_ms))')
  const insert = db.prepare('insert into perpetual_positioning_15m values (?,?,?,?,?,?)')
  insert.run('btc', Date.parse('2026-12-13T15:30:00.000Z'), 5_000_000_000, null, null, '2026-12-13T15:30:10.000Z')
  insert.run('btc', Date.parse('2026-12-13T15:45:00.000Z'), 5_073_231_101.6, null, null, '2026-12-13T15:45:10.000Z')
  db.close()
}

describe('createNewsReadingHistoryLookup：历史库里的上一期', () => {
  it('资金费率：取现值之前最近的一档，单位 percent', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(dir)
    seedFunding(dir)
    const lookup = createNewsReadingHistoryLookup({ dataDir: dir })
    const point = lookup({ sourceId: 'binance-futures-positioning', metric: 'funding-rate-percent', subject: 'BTC', before: '2026-12-13T16:00:00.000Z' })
    expect(point).toEqual({ value: 0.002353, observedAt: '2026-12-13T08:00:00.000Z', unit: 'percent' })
  })

  it('持仓：取 15 分钟前那一档，单位 USD', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(dir)
    seedPositioning(dir)
    const lookup = createNewsReadingHistoryLookup({ dataDir: dir })
    const point = lookup({ sourceId: 'binance-futures-positioning', metric: 'open-interest-notional-usd', subject: 'BTC', before: '2026-12-13T15:45:00.000Z' })
    expect(point).toEqual({ value: 5_000_000_000, observedAt: '2026-12-13T15:30:00.000Z', unit: 'USD' })
  })

  it('时点等于现值的不算上一期（严格更早）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(dir)
    seedFunding(dir)
    const lookup = createNewsReadingHistoryLookup({ dataDir: dir })
    expect(lookup({ sourceId: 'binance-futures-positioning', metric: 'funding-rate-percent', subject: 'BTC', before: '2026-12-13T08:00:00.000Z' })).toBeUndefined()
  })

  it('没有历史表 / 文件不在 / 指标不认识 / 标的不认识：都返回 undefined，不抛', () => {
    const empty = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(empty)
    const emptyLookup = createNewsReadingHistoryLookup({ dataDir: empty })
    expect(emptyLookup({ sourceId: 'binance-futures-positioning', metric: 'funding-rate-percent', subject: 'BTC', before: '2026-12-13T16:00:00.000Z' })).toBeUndefined()
    const dir = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(dir)
    seedFunding(dir)
    const lookup = createNewsReadingHistoryLookup({ dataDir: dir })
    expect(lookup({ sourceId: 'defillama-stablecoins', metric: 'change-1d-usd', subject: 'stablecoins', before: '2026-12-13T16:00:00.000Z' })).toBeUndefined()
    expect(lookup({ sourceId: 'binance-futures-positioning', metric: 'funding-rate-percent', subject: 'SOL', before: '2026-12-13T16:00:00.000Z' })).toBeUndefined()
  })

  it('间隔由调用方（newsReadingBaselinesOf）按 7 天筛：读口只保证「之前最近一条」', () => {
    const dir = mkdtempSync(join(tmpdir(), 'reading-history-'))
    dirs.push(dir)
    const db = openSqliteDatabase(join(dir, 'funding-rate-history.sqlite'))
    db.exec("create table funding_rate_history (asset text not null, funding_time_ms integer not null, rate_percent real not null, collected_at text not null, primary key (asset, funding_time_ms))")
    db.prepare('insert into funding_rate_history values (?,?,?,?)').run('btc', Date.parse('2026-11-01T00:00:00.000Z'), 0.5, '2026-11-01T00:00:10.000Z')
    db.close()
    const lookup = createNewsReadingHistoryLookup({ dataDir: dir })
    const point = lookup({ sourceId: 'binance-futures-positioning', metric: 'funding-rate-percent', subject: 'BTC', before: '2026-11-09T00:00:00.000Z' })
    expect(point?.observedAt).toBe('2026-11-01T00:00:00.000Z')
    // 8 天的间隔由调用方判「不算上一期」，读口本身只负责「之前最近一条」。
    expect(Date.parse('2026-11-09T00:00:00.000Z') - Date.parse(point!.observedAt)).toBe(8 * 24 * HOUR)
  })
})
