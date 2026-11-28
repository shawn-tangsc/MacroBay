import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { projectStandardValues, readStandardProjectionFrom } from './marketCalendarStandardProjection'

/**
 * `readStandardProjectionFrom` 是标准值的**唯一读口**（界面设计 2026-11-28 复核时点出的缺口）：
 * 两态用例都直接注入 `sourceProviderId`，那段 SQL 一行没被测过。这里用**真 SQLite 夹具**。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))

const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }

/** 建一份标准表夹具；`column: 'missing'` 用老结构（没有 `source_provider_id` 这一列）。 */
function database(options: Readonly<{ providerId?: string | number | null; column?: 'missing' | 'present' }> = {}): DatabaseSync {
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
    scheduled_date text not null, values_json text not null, observed_at text not null, source_provider_id not null)`)
  db.prepare('insert into mi_calendar_events values (?,?,?,?,?,?,?)')
      .run('FR', identity.metricKey, identity.periodKey, '2026-11-27', JSON.stringify({ consensus: '-0.4%', previous: '0.4%', actual: '0.1%' }), '2026-11-27T08:10:00.000Z', options.providerId ?? null)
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

it('reads an official feed id from a real row and marks the row verified', () => {
  const projected = project(database({ providerId: 'macro-calendar-bls' }))
  expect(projected.providerActual).toEqual({ displayValue: '0.1%' })
  expect(projected.sourceObservedAt).toBe('2026-11-27T08:10:00.000Z')
  expect(projected.coverage).toBe('available')
})

it('reads a market-written row from a real row and keeps the verification marker', () => {
  for (const providerId of ['narwhal', '0xrouter']) {
    const projected = project(database({ providerId }))
    expect(projected.providerActual, providerId).toEqual({ displayValue: '0.1%' })
    expect(projected.coverage, providerId).toBe('observed-unverified')
  }
})

it('treats an empty provider id as "we cannot tell who wrote it", not as official', () => {
  const projected = project(database({ providerId: '' }))
  expect(projected.providerActual).toEqual({ displayValue: '0.1%' })
  expect(projected.coverage).toBe('observed-unverified')
})

it('treats a non-string provider id the same way, instead of throwing', () => {
  const projected = project(database({ providerId: 42 }))
  expect(projected.providerActual).toEqual({ displayValue: '0.1%' })
  expect(projected.coverage).toBe('observed-unverified')
})

/**
 * **这一条钉的是今天的行为，不是我们希望的行为**（架构师 2026-11-28 要知道缺列该「炸」还是该「当没有」）：
 * 老结构没有 `source_provider_id` 这一列时，`prepare` 抛错被 `readStandardProjectionFrom` 的 catch 吞成
 * 「没有标准行」——于是**有标准值的那一行会悄悄退回观测值**，界面上看不出任何异常。
 */
it('pins today\'s behaviour when the column does not exist: the row quietly falls back to the observation', () => {
  const db = database({ column: 'missing' })
  // 读口本身：返回 undefined（当成「没有标准行」），不抛。
  expect(readStandardProjectionFrom(db, identity)).toBeUndefined()
  const projected = project(db)
  // 值退回观测行 —— 标准表里明明有 -0.4 / 0.4 / 0.1，读者看到的却是观测行的 9.9。
  expect(projected.providerActual).toEqual({ displayValue: '9.9' })
  expect(projected.consensus).toBeNull()
  expect(projected.coverage).toBe('observed-unverified')
})

it('answers nothing for a library with no standard table at all, instead of throwing', () => {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  expect(readStandardProjectionFrom(db, identity)).toBeUndefined()
})
