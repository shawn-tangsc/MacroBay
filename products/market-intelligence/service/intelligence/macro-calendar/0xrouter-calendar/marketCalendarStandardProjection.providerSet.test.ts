import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { ensureCalendarStandardTables } from '../marketCalendarStandardSchema'
import { upsertCalendarStandardRow } from '../marketCalendarStandardTable'
import { projectStandardValues, readStandardProjectionFrom } from './marketCalendarStandardProjection'

/**
 * **标记不许随采集顺序翻转**（架构师 2026-11-28 ④）。
 *
 * 值是 `json_patch` 合并写进去的，`source_provider_id` 只是最后写者；同一行被官方与市场双写命中时，
 * 「市场 · 未验证」会随采集顺序出现/消失。判据改成读 **append-only 的值来源集合**：
 * 任一非官方源写过值 → 未验证（粘性，永不回到已核验）；全是官方源 → 已核验。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))
const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }
const asOf = '2026-11-27T09:00:00.000Z'

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  // 真实库里这张表由 `macroCalendarSchema` 先建出来；标准表那一段只往里戳版本号。
  db.exec('create table if not exists mi_macro_calendar_migrations (version integer primary key)')
  ensureCalendarStandardTables(db)
  return db
}

/** 真实写入口写一行：值与来源都走 `upsertCalendarStandardRow`，不是手搓 SQL。 */
function write(db: DatabaseSync, providerId: string, values: Readonly<{ actual?: string; previous?: string; consensus?: string }>): void {
  upsertCalendarStandardRow(db, {
    countryCode: 'FR', metricKey: identity.metricKey, periodKey: identity.periodKey,
    scheduledDate: '2026-11-27', scheduledAt: '2026-11-27T07:45:00.000Z', timePrecision: 'minute',
    valuesJson: JSON.stringify(values), sourceProviderId: providerId, sourceEventId: JSON.stringify(['215059', 79643]),
    parserVersion: 'derived', observedAt: asOf, firstSeenAt: asOf, dataObservedAt: asOf,
    firstScheduledDate: '2026-11-27'
  } as never)
}

const observed = (): MarketCalendarEvent => Object.freeze({
  eventKey: 'e-1', title: '法国 CPI(月率)', countryCode: 'FR', eventType: 'economic-indicator',
  scheduledAt: '2026-11-27T07:45:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
  source: 'Narwhal', sourceObservedAt: '2026-11-27T08:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

function project(db: DatabaseSync) {
  return projectStandardValues({ event: observed(), identity, lookup: (input) => readStandardProjectionFrom(db, input) })
}

it('ends unverified no matter whether the official or the market source wrote last', () => {
  const officialThenMarket = database()
  write(officialThenMarket, 'macro-calendar-bls', { actual: '0.1%' })
  write(officialThenMarket, 'narwhal', { previous: '0.4%' })

  const marketThenOfficial = database()
  write(marketThenOfficial, 'narwhal', { previous: '0.4%' })
  write(marketThenOfficial, 'macro-calendar-bls', { actual: '0.1%' })

  // 两种写入顺序：值一样、标记一样，都是未验证。
  expect(project(officialThenMarket).coverage).toBe('observed-unverified')
  expect(project(marketThenOfficial).coverage).toBe('observed-unverified')
  expect(project(officialThenMarket).providerActual).toEqual({ displayValue: '0.1%' })
  expect(project(marketThenOfficial).providerActual).toEqual({ displayValue: '0.1%' })
})

it('stays verified only while every provider that wrote a value is official', () => {
  const db = database()
  write(db, 'macro-calendar-bls', { actual: '0.1%' })
  write(db, 'macro-calendar-bea', { previous: '0.4%' })
  expect(project(db).coverage).toBe('available')
})

it('keeps the observation coverage for a row whose provider set is empty (old row before backfill)', () => {
  const db = database()
  write(db, 'narwhal', { actual: '0.1%' })
  db.exec("update mi_calendar_events set value_source_providers = '[]'")
  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual([])
  expect(project(db).coverage).toBe('observed-unverified')
})

it('writes the provider set as an append-only union, newest provider added once', () => {
  const db = database()
  write(db, 'narwhal', { previous: '0.4%' })
  write(db, 'narwhal', { actual: '0.1%' })
  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual(['narwhal'])
  write(db, 'macro-calendar-bls', { consensus: '-0.4%' })
  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual(['narwhal', 'macro-calendar-bls'])
})
