import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { refreshPublishedReleaseValues } from './marketCalendarHistoricalValueFill'

const now = '2026-11-25T14:10:00.000Z'

/** 一行**已发布且有值**的标准行：这是回刷的判据样本（BEA 修订前的 9 月年率）。 */
const published = (metricKey: string, periodKey: string, scheduledDate: string, actual: string) => ({
  countryCode: 'USA', metricKey, periodKey, scheduledDate, timePrecision: 'date' as const,
  status: 'published' as const, valuesJson: JSON.stringify({ actual, previous: '3.5' }),
  sourceProviderId: 'macro-calendar-bea', sourceEventId: `${metricKey}|${periodKey}`,
  parserVersion: 'v1', observedAt: '2026-10-29T12:30:00.000Z', firstSeenAt: '2026-10-29T12:30:00.000Z'
})

function setup(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  // 库里的 9 月年率 = 3.64887（显示 3.6%）；BEA 今晚修订后 FRED 给 3.66925（3.7%）。
  upsertCalendarStandardRow(database, published('US.PCE.SA.YOY', '2026-09', '2026-10-29', '3.64887'))
  // 没有登记官方序列的码：一次都不问。
  upsertCalendarStandardRow(database, published('US.NONFARM.SA.CHANGE', '2026-09', '2026-10-02', '29'))
  // 空值行归历史补值，不归回刷。
  upsertCalendarStandardRow(database, {
    ...published('US.CORE_PCE.SA.YOY', '2026-10', '2026-11-25', '0'),
    status: 'backfilling', valuesJson: '{}'
  })
  return database
}

const rowOf = (database: DatabaseSync, metricKey: string) => {
  const row = database.prepare(`select status, values_json, observed_at from mi_calendar_events where metric_key = ?`).get(metricKey) as
    { status: string; values_json: string; observed_at: string }
  return { ...row, values: JSON.parse(row.values_json) as Record<string, string> }
}

describe('官方序列修订回刷（用户 2026-11-25 报卡片数据不对）', () => {
  it('revised official value overwrites the stored one and leaves an audit row', async () => {
    const database = setup()
    const asked: string[] = []
    const report = await refreshPublishedReleaseValues(database, {
      nowMs: Date.parse(now),
      readSeries: async (metricKey) => {
        asked.push(metricKey)
        return new Map([['2026-09', '3.66925'], ['2026-08', '3.45519']])
      }
    })
    // 只问登记过官方序列的码；非农那条一次都没问。
    expect(asked).toEqual(['US.PCE.SA.YOY'])
    expect(report.refreshed).toBe(1)
    const row = rowOf(database, 'US.PCE.SA.YOY')
    // 判据就是这一条：3.64887 → 3.66925（卡片从 3.6% 变 3.7%），状态仍是 published。
    expect(row.values.actual).toBe('3.66925')
    expect(row.values.previous).toBe('3.5')
    expect(row.status).toBe('published')
    expect(row.observed_at).toBe(now)
    const audit = database.prepare(`select value_before, value_after, decision, provider_id from mi_calendar_value_revisions
      where metric_key = 'US.PCE.SA.YOY'`).all() as Array<{ value_before: string; value_after: string; decision: string; provider_id: string }>
    expect(audit).toEqual([{ value_before: '3.64887', value_after: '3.66925', decision: 'write', provider_id: 'fred-rates-liquidity' }])
  })

  it('is idempotent: the second pass reports unchanged and writes nothing', async () => {
    const database = setup()
    const readSeries = async () => new Map([['2026-09', '3.66925']])
    await refreshPublishedReleaseValues(database, { nowMs: Date.parse(now), readSeries })
    const second = await refreshPublishedReleaseValues(database, { nowMs: Date.parse(now), readSeries })
    expect(second.refreshed).toBe(0)
    expect(second.unchanged).toBe(1)
    const audits = database.prepare(`select count(*) as n from mi_calendar_value_revisions`).get() as { n: number }
    expect(audits.n).toBe(1)
  })

  it('keeps rows the official series has no observation for, and never reads a metric without a series', async () => {
    const database = setup()
    const report = await refreshPublishedReleaseValues(database, {
      nowMs: Date.parse(now),
      readSeries: async () => new Map([['2026-01', '9.9']])
    })
    expect(report.refreshed).toBe(0)
    expect(report.skipped['no-observation']).toBe(1)
    expect(report.skipped['no-series']).toBe(1)
    expect(rowOf(database, 'US.PCE.SA.YOY').values.actual).toBe('3.64887')
    // 空值行（backfilling）不在回刷范围里：它归历史补值。
    expect(rowOf(database, 'US.CORE_PCE.SA.YOY').values).toEqual({})
  })

  it('treats a failed read as an error to retry, not as "the value did not change"', async () => {
    const database = setup()
    const errors: string[] = []
    const report = await refreshPublishedReleaseValues(database, {
      nowMs: Date.parse(now),
      readSeries: async () => { throw new Error('fred down') },
      onError: (message) => errors.push(message)
    })
    expect(report.refreshed).toBe(0)
    expect(report.unchanged).toBe(0)
    expect(report.skipped['read-failed']).toBe(1)
    expect(errors).toHaveLength(1)
    expect(rowOf(database, 'US.PCE.SA.YOY').values.actual).toBe('3.64887')
  })
})