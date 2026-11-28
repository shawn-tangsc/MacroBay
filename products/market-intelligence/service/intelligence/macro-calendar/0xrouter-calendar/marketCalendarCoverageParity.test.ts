import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { ensureCalendarStandardTables } from '../marketCalendarStandardSchema'
import { upsertCalendarStandardRow } from '../marketCalendarStandardTable'
import { standardRowToMarketEvent } from '../marketCalendarStandardEventAdapter'
import { readStandardCalendarMonth } from '../marketCalendarStandardMonthRead'
import { coverageForValueSources, projectStandardValues, readStandardProjectionFrom } from './marketCalendarStandardProjection'

/**
 * **同一个事实，两条读取路径必须给同一个答案**（界面设计 2026-11-28：标记随采集顺序翻转的成因）。
 *
 * - 日历页当日列表：`readStandardCalendarMonth` → `toMarketCalendarEventRow` → `coverage`；
 * - 市场观测 / 抽屉：`readStandardProjectionFrom` → `projectStandardValues` → `coverage`。
 *
 * 两边都只准调 `coverageForValueSources`。把列表页那一条改回单值判据，这条用例必须红。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))
const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }
const asOf = '2026-11-27T09:00:00.000Z'

function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('create table if not exists mi_macro_calendar_migrations (version integer primary key)')
  ensureCalendarStandardTables(db)
  return db
}

function write(db: DatabaseSync, providerId: string, values: Readonly<{ actual?: string; consensus?: string }>): void {
  upsertCalendarStandardRow(db, {
    countryCode: 'FR', metricKey: identity.metricKey, periodKey: identity.periodKey,
    scheduledDate: '2026-11-27', scheduledAt: '2026-11-27T07:45:00.000Z', timePrecision: 'minute',
    valuesJson: JSON.stringify(values), sourceProviderId: providerId, sourceEventId: JSON.stringify(['215059', 79643]),
    parserVersion: 'derived', observedAt: asOf, firstSeenAt: asOf, dataObservedAt: asOf, firstScheduledDate: '2026-11-27'
  } as never)
}

const observed = (): MarketCalendarEvent => Object.freeze({
  eventKey: 'e-1', title: '法国 CPI(月率)', countryCode: 'FR', eventType: 'economic-indicator',
  scheduledAt: '2026-11-27T07:45:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
  source: 'Narwhal', sourceObservedAt: '2026-11-27T08:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

/** 抽屉那一面（市场观测投影）。 */
const drawerCoverage = (db: DatabaseSync) => projectStandardValues({
  event: observed(), identity, lookup: (input) => readStandardProjectionFrom(db, input)
}).coverage

/** 日历页当日列表那一面（标准月读 + 适配器）。 */
function listCoverage(db: DatabaseSync): string | undefined {
  const rows = readStandardCalendarMonth(db, { month: '2026-11' })
  const row = rows.find((candidate) => candidate.metricKey === identity.metricKey)
  if (row === undefined) return undefined
  return standardRowToMarketEvent(row, { locale: 'zh', resolveTitle: () => undefined } as never).coverage
}

it('gives both surfaces the same coverage, whichever source wrote last', () => {
  const officialThenMarket = database()
  write(officialThenMarket, 'macro-calendar-bls', { actual: '0.1%' })
  write(officialThenMarket, 'narwhal', { consensus: '-0.4%' })

  const marketThenOfficial = database()
  write(marketThenOfficial, 'narwhal', { consensus: '-0.4%' })
  write(marketThenOfficial, 'macro-calendar-bls', { actual: '0.1%' })

  for (const db of [officialThenMarket, marketThenOfficial]) {
    expect(listCoverage(db)).toBe('observed-unverified')
    expect(drawerCoverage(db)).toBe('observed-unverified')
    expect(listCoverage(db)).toBe(drawerCoverage(db))
  }
})

it('keeps both surfaces verified for a row only official feeds wrote', () => {
  const db = database()
  write(db, 'macro-calendar-bls', { actual: '0.1%' })
  expect(listCoverage(db)).toBe('available')
  expect(drawerCoverage(db)).toBe('available')
})

it('shares one implementation, so the two fallbacks are the only difference', () => {
  // 集合为空时，两条路径各自的兜底不同（投影给观测行原 coverage、列表给单值判定），
  // 但集合一旦非空，判定完全由同一个函数给出。
  expect(coverageForValueSources(['macro-calendar-bls'], 'observed-unverified')).toBe('available')
  expect(coverageForValueSources(['macro-calendar-bls', 'narwhal'], 'available')).toBe('observed-unverified')
  expect(coverageForValueSources([], 'available')).toBe('available')
})
