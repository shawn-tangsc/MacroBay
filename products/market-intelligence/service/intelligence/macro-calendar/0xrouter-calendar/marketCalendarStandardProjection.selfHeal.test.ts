import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../../contracts/macro/marketCalendarQueryContracts'
import { ensureCalendarStandardTables } from '../marketCalendarStandardSchema'
import { readStandardCalendarMonth } from '../marketCalendarStandardMonthRead'
import { standardRowToMarketEvent } from '../marketCalendarStandardEventAdapter'
import { projectStandardValues, readStandardProjectionFrom } from './marketCalendarStandardProjection'

/**
 * **已经跑过 v27 的库也要被订正到**（界面设计 2026-11-28 查出的真缺陷）。
 *
 * v27 的回填包在「列不存在」里。`c5681ce30` 先落过单值回填，凡是在那之后打开过库的环境，
 * 列已存在 → 整段跳过 → 带 consensus 的老行仍是单元素 → 两面继续显示「已核验」（两面错得一致）。
 * 所以订正必须是**按证据判的幂等数据订正**，不能按列有无判。
 */
const databases: DatabaseSync[] = []
afterEach(() => databases.splice(0).forEach(db => db.close()))
const identity = { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' }

/** 造一个「列已存在、值里带 consensus、集合仍是单元素」的库：正是跑过 c5681ce30 的那一档。 */
function alreadyMigratedLibrary(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('create table if not exists mi_macro_calendar_migrations (version integer primary key)')
  ensureCalendarStandardTables(db)
  db.prepare(`insert into mi_calendar_events
    (country_code, metric_key, period_key, scheduled_date, first_scheduled_date, time_precision, values_json,
     source_provider_id, source_event_id, parser_version, observed_at, first_seen_at, value_source_providers)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run('FR', identity.metricKey, identity.periodKey, '2026-11-27', '2026-11-27', 'minute',
      JSON.stringify({ actual: '0.1%', consensus: '-0.4%' }), 'macro-calendar-bls', '["215059",79643]',
      'v', '2026-11-27T09:00:00.000Z', '2026-11-27T09:00:00.000Z', JSON.stringify(['macro-calendar-bls']))
  return db
}

const observed = (): MarketCalendarEvent => Object.freeze({
  eventKey: 'e-1', title: '法国 CPI(月率)', countryCode: 'FR', eventType: 'economic-indicator',
  scheduledAt: '2026-11-27T07:45:00.000Z', consensus: null, providerPrevious: null, providerActual: null,
  source: 'Narwhal', sourceObservedAt: '2026-11-27T08:00:00.000Z', coverage: 'observed-unverified'
} as MarketCalendarEvent)

const drawerCoverage = (db: DatabaseSync) => projectStandardValues({
  event: observed(), identity, lookup: (input) => readStandardProjectionFrom(db, input)
}).coverage

const listCoverage = (db: DatabaseSync) => {
  const row = readStandardCalendarMonth(db, { month: '2026-11' }).find((candidate) => candidate.metricKey === identity.metricKey)!
  return standardRowToMarketEvent(row, { locale: 'zh', resolveTitle: () => undefined } as never).coverage
}

it('appends the unattributed hint on a library that already has the column, and both surfaces go unverified', () => {
  const db = alreadyMigratedLibrary()
  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual(['macro-calendar-bls'])

  // 建表这一段就是生产每次打开都会跑的那一步。
  ensureCalendarStandardTables(db)

  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual(['macro-calendar-bls', 'unattributed'])
  expect(drawerCoverage(db)).toBe('observed-unverified')
  expect(listCoverage(db)).toBe('observed-unverified')

  // 幂等：再跑一次不增生。
  ensureCalendarStandardTables(db)
  expect(readStandardProjectionFrom(db, identity)?.valueSourceProviders).toEqual(['macro-calendar-bls', 'unattributed'])
})

it('leaves a row without a consensus alone', () => {
  const db = new DatabaseSync(':memory:')
  databases.push(db)
  db.exec('create table if not exists mi_macro_calendar_migrations (version integer primary key)')
  ensureCalendarStandardTables(db)
  db.prepare(`insert into mi_calendar_events
    (country_code, metric_key, period_key, scheduled_date, first_scheduled_date, time_precision, values_json,
     source_provider_id, source_event_id, parser_version, observed_at, first_seen_at, value_source_providers)
    values (?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run('US', 'US.CPI.NSA.YOY', '2026-10', '2026-10-15', '2026-10-15', 'minute',
      JSON.stringify({ actual: '3.1%', previous: '3.0%' }), 'macro-calendar-bls', '["2",2]',
      'v', '2026-10-15T09:00:00.000Z', '2026-10-15T09:00:00.000Z', JSON.stringify(['macro-calendar-bls']))

  ensureCalendarStandardTables(db)
  expect(readStandardProjectionFrom(db, { countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10' })
    ?.valueSourceProviders).toEqual(['macro-calendar-bls'])
})
