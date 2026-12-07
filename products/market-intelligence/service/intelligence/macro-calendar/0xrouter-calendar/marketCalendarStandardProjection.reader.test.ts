import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { projectStandardValues, readStandardProjectionFrom, StandardProjectionReadError } from './marketCalendarStandardProjection'

/**
 * `readStandardProjectionFrom` 是标准值的**唯一读口**（界面设计 2026-11-28 复核时点出的缺口）：
 * 两态用例都直接注入 `sourceProviderId`，那段 SQL 一行没被测过。这里用**真 SQLite 夹具**。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))

const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }

/** 建一份标准表夹具；`column: 'missing'` 用老结构（没有 `source_provider_id` 这一列）。 */
function database(options: Readonly<{ providers?: readonly string[]; badProviders?: string; column?: 'missing' | 'present' }> = {}): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  if (options.column === 'missing') {
    db.exec(`create table mi_calendar_events (country_code text not null, metric_key text not null, period_key text not null,
      scheduled_date text not null, values_json text not null, observed_at text not null)`)
    db.prepare('insert into mi_calendar_events values (?,?,?,?,?,?)')
      .run('FR', identity.metricKey, identity.periodKey, '2026-11-27', JSON.stringify({ consensus: '-0.4%', previous: '0.4%', actual: '0.1%' }), '2026-11-27T08:10:00.000Z')
    return db
  }
  db.exec(`create table mi_calendar_events (country_code text not null, metric_key text not null, period_key text not null,
    scheduled_date text not null, values_json text not null, observed_at text not null,
    source_provider_id text not null, value_source_providers text not null, web_backfill_json text)`)
  const providers = options.providers ?? []
  db.prepare('insert into mi_calendar_events values (?,?,?,?,?,?,?,?,?)')
    .run('FR', identity.metricKey, identity.periodKey, '2026-11-27',
      JSON.stringify({ consensus: '-0.4%', previous: '0.4%', actual: '0.1%' }), '2026-11-27T08:10:00.000Z',
      providers[0] ?? 'unknown', options.badProviders ?? JSON.stringify(providers), null)
  return db
}

const observed = (): MarketCalendarEvent => Object.freeze({
  eventKey: 'e-1', title: '法国 CPI(月率)', countryCode: 'FR', eventType: 'economic-indicator',
  scheduledAt: '2026-11-27T07:45:00.000Z', consensus: null, providerPrevious: null, providerActual: { displayValue: '9.9' },
  source: 'Narwhal', sourceObservedAt: '2026-11-27T08:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

function project(db: DatabaseSync) {
  return projectStandardValues({ event: observed(), identity, lookup: (input) => readStandardProjectionFrom(db, input) })
}

it('reads an official provider set from a real row and marks the row verified', () => {
  const projected = project(database({ providers: ['macro-calendar-bls'] }))
  expect(projected.providerActual).toEqual({ displayValue: '0.1%' })
  expect(projected.sourceObservedAt).toBe('2026-11-27T08:10:00.000Z')
  expect(projected.coverage).toBe('available')
})

it('keeps the marker when a market source is anywhere in the provider set', () => {
  for (const providers of [['narwhal'], ['0xrouter'], ['macro-calendar-bls', 'narwhal']]) {
    const projected = project(database({ providers }))
    expect(projected.providerActual, providers.join(',')).toEqual({ displayValue: '0.1%' })
    expect(projected.coverage, providers.join(',')).toBe('observed-unverified')
  }
})

it('keeps the observation coverage when the provider set is empty', () => {
  const projected = project(database({ providers: [] }))
  expect(projected.providerActual).toEqual({ displayValue: '0.1%' })
  expect(projected.coverage).toBe('observed-unverified')
})

it('throws when the provider set column holds something that is not a JSON array of ids', () => {
  expect(() => readStandardProjectionFrom(database({ providers: ['narwhal'], badProviders: 'narwhal' }), identity))
    .toThrow(StandardProjectionReadError)
  expect(() => readStandardProjectionFrom(database({ providers: ['narwhal'], badProviders: '{"a":1}' }), identity))
    .toThrow(StandardProjectionReadError)
})

/**
 * **缺列 = 读不了，不是「没有标准行」**（架构师 2026-11-28 裁的）。
 *
 * 旧行为是把 `prepare` 抛出的「no such column」吞成 `undefined`，于是标准表里明明有值的那一行
 * 会悄悄退回观测值——界面上看不出异常。现在只有「表还没建」才算没有标准行，其余一律上抛。
 */
it('throws instead of quietly falling back when the standard table lacks the column', () => {
  const db = database({ column: 'missing' })
  let thrown: unknown
  try { readStandardProjectionFrom(db, identity) } catch (error) { thrown = error }
  expect(thrown).toBeInstanceOf(StandardProjectionReadError)
  expect((thrown as StandardProjectionReadError).stage).toBe('prepare')
  expect((thrown as StandardProjectionReadError).identity).toEqual(identity)
  // 投影层不许把它吞掉：错误要穿过去，交给页面那一层说「这个月读不到」。
  expect(() => project(db)).toThrow(StandardProjectionReadError)
})

it('answers nothing for a library with no standard table at all, instead of throwing', () => {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  expect(readStandardProjectionFrom(db, identity)).toBeUndefined()
})
