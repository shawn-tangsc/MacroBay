import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { zeroXRouterCanonicalIdentity } from '@capabilities/event-watch'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from '@capabilities/event-watch'
import { mergePcePriceIndexRows } from './marketCalendarPceCodeMerge'

const now = '2026-12-22T02:40:00.000Z'

function setup(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  return database
}

function seed(database: DatabaseSync, input: Readonly<{
  metricKey: string
  periodKey: string
  scheduledDate: string
  providerId: string
  sourceEventId: string
  valuesJson: string
  status: 'scheduled' | 'published' | 'unknown'
  identityKind?: 'code' | 'source'
  numericJson?: string
  sourceLabel?: string
}>): void {
  upsertCalendarStandardRow(database, {
    countryCode: 'US',
    metricKey: input.metricKey,
    periodKey: input.periodKey,
    scheduledDate: input.scheduledDate,
    firstScheduledDate: input.scheduledDate,
    scheduledAt: `${input.scheduledDate}T13:30:00.000Z`,
    timePrecision: 'minute',
    status: input.status,
    ...(input.identityKind === undefined ? {} : { identityKind: input.identityKind }),
    ...(input.sourceLabel === undefined ? {} : { sourceLabel: input.sourceLabel }),
    valuesJson: input.valuesJson,
    ...(input.numericJson === undefined ? {} : { numericJson: input.numericJson }),
    sourceProviderId: input.providerId,
    sourceEventId: input.sourceEventId,
    parserVersion: 'fixture',
    observedAt: now,
    firstSeenAt: now
  })
}

const readRow = (database: DatabaseSync, metricKey: string, periodKey: string) =>
  database.prepare(`select * from mi_calendar_events
    where country_code = 'US' and metric_key = ? and period_key = ?`).get(metricKey, periodKey) as
    Record<string, unknown> | undefined

describe('0xRouter PCE 月率/年率接到规范 PCE 码', () => {
  it.each([
    ['215716', 'US.CORE_PCE.SA.MOM'],
    ['215718', 'US.CORE_PCE.SA.YOY'],
    ['215719', 'US.PCE.SA.MOM'],
    ['215720', 'US.PCE.SA.YOY'],
    ['214291', 'US.PCE.SA.MOM'],
    ['215023', 'US.CORE_PCE.SA.MOM']
  ])('id %s 解析为 %s', (indicatorId, metricKey) => {
    expect(zeroXRouterCanonicalIdentity({
      countryCode: 'US', indicatorId, scheduledAt: '2026-12-23T13:30:00.000Z'
    })?.metricKey).toBe(metricKey)
  })
})

describe('PCE 旧码行并回规范码行', () => {
  it('未发布的规范行把旧码行的前值与预期并进来，公布值仍为空（value_state=missing）', () => {
    const database = setup()
    seed(database, {
      metricKey: 'US.PCE.SA.MOM', periodKey: '2026-11', scheduledDate: '2026-12-23',
      providerId: 'macro-calendar-bea', sourceEventId: 'US.PCE.2026-11', valuesJson: '{}', status: 'scheduled'
    })
    seed(database, {
      metricKey: 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM', periodKey: '2026-11',
      scheduledDate: '2026-12-23', providerId: '0xrouter', sourceEventId: '["215719",81262]',
      valuesJson: JSON.stringify({ previous: '0.3%', consensus: '0.1%' }), status: 'unknown',
      identityKind: 'source',
      numericJson: JSON.stringify({
        v: 1, state: 'available', unit: 'percent',
        values: { previous: 0.3, consensus: 0.1 }, decimals: { previous: 1, consensus: 1 },
        parserVersion: 'calendar-numeric-v1'
      })
    })
    database.prepare(`insert or replace into mi_calendar_event_source_ids
      (provider_id, source_event_id, country_code, metric_key, period_key, first_scheduled_date, observed_at)
      values ('0xrouter', '["215719",81262]', 'US', 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM',
        '2026-11', '2026-12-23', ?)`).run(now)

    const report = mergePcePriceIndexRows(database)
    expect(report).toMatchObject({ scanned: 1, merged: 1, renamed: 0, removedRows: 1 })
    const row = readRow(database, 'US.PCE.SA.MOM', '2026-11')!
    expect(JSON.parse(String(row.values_json))).toEqual({ previous: '0.3%', consensus: '0.1%' })
    expect(row.value_state).toBe('missing')
    expect(JSON.parse(String(row.value_source_providers))).toEqual(expect.arrayContaining(['0xrouter']))
    expect(readRow(database, 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM', '2026-11')).toBeUndefined()
    const ledger = database.prepare(`select metric_key from mi_calendar_event_source_ids
      where provider_id = '0xrouter'`).get() as { metric_key: string }
    expect(ledger.metric_key).toBe('US.PCE.SA.MOM')
  })

  it('已发布的规范行保留官方 actual，只补缺失的 previous/consensus；numeric 也按字段合并', () => {
    const database = setup()
    seed(database, {
      metricKey: 'US.PCE.SA.MOM', periodKey: '2026-10', scheduledDate: '2026-11-25',
      providerId: 'macro-calendar-bea', sourceEventId: 'US.PCE.2026-10',
      valuesJson: JSON.stringify({ actual: '0.31750' }), status: 'published',
      numericJson: JSON.stringify({
        v: 1, state: 'available', unit: 'percent', values: { actual: 0.3175 },
        decimals: { actual: 5 }, parserVersion: 'calendar-numeric-v1'
      })
    })
    seed(database, {
      metricKey: 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM', periodKey: '2026-10',
      scheduledDate: '2026-11-25', providerId: '0xrouter', sourceEventId: '["215026",79403]',
      valuesJson: JSON.stringify({ consensus: '0.3%', previous: '0.5%', actual: '0.3%' }),
      status: 'published',
      numericJson: JSON.stringify({
        v: 1, state: 'available', unit: 'percent',
        values: { previous: 0.5, consensus: 0.3, actual: 0.3 },
        decimals: { previous: 1, consensus: 1, actual: 1 },
        parserVersion: 'calendar-numeric-v1'
      })
    })

    mergePcePriceIndexRows(database)
    const row = readRow(database, 'US.PCE.SA.MOM', '2026-10')!
    expect(JSON.parse(String(row.values_json))).toEqual({
      previous: '0.5%', consensus: '0.3%', actual: '0.31750'
    })
    expect(JSON.parse(String(row.numeric_json))).toMatchObject({
      state: 'available',
      values: { actual: 0.3175, previous: 0.5, consensus: 0.3 }
    })
    expect(row.value_state).toBe('present')
    expect(readRow(database, 'US.PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.MOM', '2026-10')).toBeUndefined()
  })

  it('规范行还没有时原地改名，第二次跑不再改动（幂等）', () => {
    const database = setup()
    seed(database, {
      metricKey: 'US.CORE_PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.YOY', periodKey: '2026-11',
      scheduledDate: '2026-12-23', providerId: '0xrouter', sourceEventId: '["215718",81278]',
      valuesJson: JSON.stringify({ previous: '3.3%', consensus: '3.3%' }), status: 'unknown',
      identityKind: 'source'
    })

    const first = mergePcePriceIndexRows(database)
    expect(first).toMatchObject({ scanned: 1, merged: 0, renamed: 1, removedRows: 0 })
    const row = readRow(database, 'US.CORE_PCE.SA.YOY', '2026-11')!
    expect(row.identity_kind).toBe('code')
    expect(JSON.parse(String(row.values_json))).toEqual({ previous: '3.3%', consensus: '3.3%' })
    expect(readRow(database, 'US.CORE_PERSONAL_CONSUMPTION_EXPENDITURE_PRICE.NONE.YOY', '2026-11')).toBeUndefined()

    const second = mergePcePriceIndexRows(database)
    expect(second).toEqual({ scanned: 0, merged: 0, renamed: 0, removedRows: 0 })
  })
})
