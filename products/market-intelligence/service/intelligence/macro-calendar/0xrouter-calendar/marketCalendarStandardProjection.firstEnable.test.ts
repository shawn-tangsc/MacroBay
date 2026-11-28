import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'

import { migrateMacroCalendarSchema } from '../macroCalendarSchema'
import { ensureCalendarStandardTables } from '../marketCalendarStandardSchema'
import { readStandardProjectionFrom } from './marketCalendarStandardProjection'

/**
 * 迁移 27 的两条硬要求（架构师 2026-11-28 R1 / R2）：
 *
 * 1. **回填要带 consensus 旁证**：官方三源不产 consensus，`values_json` 里有非空 consensus 的行必然
 *    被市场源写过值——回填成 `[official, 'unattributed']`，判据自然判未验证。回填后集合都是单元素，
 *    「这一行是回填出来的」就永久丢了，所以必须现在做。
 * 2. **全新库走生产装配就要有版本行**：`select version … where version = 27` 必须有一条——版本行是
 *    审计证据，不能等第一次写入才出现。
 */
const disposals: (() => void)[] = []
afterEach(() => disposals.splice(0).reverse().forEach(dispose => dispose()))

function freshLibrary(): { database: DatabaseSync; directory: string } {
  const directory = mkdtempSync(join(tmpdir(), 'mc-v27-'))
  const database = new DatabaseSync(join(directory, 'calendar.sqlite'))
  disposals.push(() => { database.close(); rmSync(directory, { recursive: true, force: true }) })
  return { database, directory }
}

it('stamps version 27 on a brand-new library, from the production migration path', () => {
  const { database } = freshLibrary()
  // 生产装配就是这个顺序：仓储打开 → `migrateMacroCalendarSchema` → 标准表。
  migrateMacroCalendarSchema(database)
  ensureCalendarStandardTables(database)
  const row = database.prepare('select version from mi_macro_calendar_migrations where version = 27').get()
  expect(row).toEqual({ version: 27 })
})

it('backfills an old row that carries a consensus with the unattributed hint, so it stays unverified', () => {
  const { database } = freshLibrary()
  // 老库形状：标准表**没有** value_source_providers 这一列。
  database.exec(`create table mi_calendar_events (country_code text not null, metric_key text not null,
    period_key text not null, scheduled_date text not null, first_scheduled_date text not null, scheduled_at text,
    time_precision text not null, status text not null default 'unknown', identity_kind text not null default 'code',
    source_label text, source_label_en text, series_id text, importance text, value_state text,
    row_kind text not null default 'release', release_dates_json text, values_json text not null, numeric_json text,
    source_provider_id text not null, source_event_id text not null, source_release_id text, parser_version text not null,
    observed_at text not null, first_seen_at text not null, data_observed_at text, first_published_actual text,
    first_published_previous text, event_type text, release_count integer not null default 1, importance_grade text,
    primary key(country_code, metric_key, period_key, first_scheduled_date))`)
  const insert = database.prepare(`insert into mi_calendar_events
    (country_code, metric_key, period_key, scheduled_date, first_scheduled_date, time_precision, values_json,
     source_provider_id, source_event_id, parser_version, observed_at, first_seen_at)
    values (?,?,?,?,?,?,?,?,?,?,?,?)`)
  // ① 官方写、但值里有 consensus → 必然被市场源写过值
  insert.run('FR', 'FR.CONSUMER_PRICE.NONE.MOM', '2026-11', '2026-11-27', '2026-11-27', 'minute',
    JSON.stringify({ actual: '0.1%', consensus: '-0.4%' }), 'macro-calendar-bls', '["1",1]', 'v', '2026-11-27T09:00:00.000Z', '2026-11-27T09:00:00.000Z')
  // ② 官方写、值里没有 consensus → 单值初始化即可
  insert.run('US', 'US.CPI.NSA.YOY', '2026-10', '2026-10-15', '2026-10-15', 'minute',
    JSON.stringify({ actual: '3.1%', previous: '3.0%' }), 'macro-calendar-bls', '["2",2]', 'v', '2026-10-15T09:00:00.000Z', '2026-10-15T09:00:00.000Z')

  ensureCalendarStandardTables(database)

  const withConsensus = readStandardProjectionFrom(database, { countryCode: 'FR', metricKey: 'FR.CONSUMER_PRICE.NONE.MOM', periodKey: '2026-11' })
  expect(withConsensus?.valueSourceProviders).toEqual(['macro-calendar-bls', 'unattributed'])
  const withoutConsensus = readStandardProjectionFrom(database, { countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10' })
  expect(withoutConsensus?.valueSourceProviders).toEqual(['macro-calendar-bls'])
})
