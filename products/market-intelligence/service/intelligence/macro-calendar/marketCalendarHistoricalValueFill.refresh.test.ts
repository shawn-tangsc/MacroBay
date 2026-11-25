import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { fillHistoricalReleaseValues, reconcileReleaseSeriesValues } from './marketCalendarHistoricalValueFill'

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

const rowOf = (database: DatabaseSync, metricKey: string, periodKey = '2026-09') => {
  const row = database.prepare(`select status, values_json, observed_at from mi_calendar_events where metric_key = ? and period_key = ?`).get(metricKey, periodKey) as
    { status: string; values_json: string; observed_at: string }
  return { ...row, values: JSON.parse(row.values_json) as Record<string, string> }
}

describe('发布落地后的序列对齐（用户 2026-11-25 报卡片数据不对）', () => {
  it('revised official value overwrites the stored one and leaves an audit row', async () => {
    const database = setup()
    const asked: string[] = []
    const report = await reconcileReleaseSeriesValues(database, {
      metricKeys: ['US.PCE.SA.YOY', 'US.NONFARM.SA.CHANGE'],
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
    // 覆盖**只动变了的那一格**：同行的 previous 不被整块替换抹掉（架构师 2026-11-25 的红线）。
    expect(row.values.previous).toBe('3.5')
    expect(row.status).toBe('published')
    expect(row.observed_at).toBe(now)
    const audit = database.prepare(`select value_before, value_after, decision, provider_id from mi_calendar_value_revisions
      where metric_key = 'US.PCE.SA.YOY'`).all() as Array<{ value_before: string; value_after: string; decision: string; provider_id: string }>
    expect(audit).toEqual([{ value_before: '3.64887', value_after: '3.66925', decision: 'write', provider_id: 'fred-rates-liquidity' }])
  })

  /**
   * 一场发布会同时提出两种活：这一期缺的格子要补、前几期被修订的要覆盖。
   * **一个码只读一次序列**，两半共用同一次请求——BEA 今晚一次改了 4–9 月，
   * 逐期问会发 6 次请求（额度 5 次/60 秒）。
   */
  it('fills the landed period and refreshes the revised earlier periods in one series read per key', async () => {
    const database = setup()
    // 10 月：年率已经有 BEA 给的值，月率那格还空着（BEA 不发布月率，等 FRED 补）。
    upsertCalendarStandardRow(database, {
      ...published('US.PCE.SA.YOY', '2026-10', '2026-11-25', '3.8'),
      status: 'published' as const
    })
    upsertCalendarStandardRow(database, {
      ...published('US.PCE.SA.MOM', '2026-10', '2026-11-25', ''),
      status: 'backfilling' as const, valuesJson: '{}'
    })
    const asked: string[] = []
    const report = await reconcileReleaseSeriesValues(database, {
      metricKeys: ['US.PCE.SA.YOY', 'US.PCE.SA.MOM'],
      nowMs: Date.parse(now),
      readSeries: async (metricKey) => {
        asked.push(metricKey)
        return metricKey === 'US.PCE.SA.YOY'
          ? new Map([['2026-10', '3.8'], ['2026-09', '3.66925']])
          : new Map([['2026-10', '0.31750'], ['2026-09', '0.49084']])
      }
    })
    // 两个码各一次，不按行问。
    expect(asked).toEqual(['US.PCE.SA.YOY', 'US.PCE.SA.MOM'])
    expect(report.filled).toBe(1)
    expect(report.refreshed).toBe(1)
    expect(report.unchanged).toBe(1)
    // 月率那一格从「没有值」变成补上的值，状态推进到已发布（补值的生命周期那一步）。
    expect(rowOf(database, 'US.PCE.SA.MOM', '2026-10')).toMatchObject({
      values: { actual: '0.31750' }, status: 'published'
    })
    // 9 月的年率按修订后的数覆盖。
    expect(rowOf(database, 'US.PCE.SA.YOY').values.actual).toBe('3.66925')
  })

  it('is idempotent: the second pass reports unchanged and writes nothing', async () => {
    const database = setup()
    const readSeries = async () => new Map([['2026-09', '3.66925']])
    await reconcileReleaseSeriesValues(database, { metricKeys: ['US.PCE.SA.YOY'], nowMs: Date.parse(now), readSeries })
    const second = await reconcileReleaseSeriesValues(database, { metricKeys: ['US.PCE.SA.YOY'], nowMs: Date.parse(now), readSeries })
    expect(second.refreshed).toBe(0)
    expect(second.unchanged).toBe(1)
    const audits = database.prepare(`select count(*) as n from mi_calendar_value_revisions`).get() as { n: number }
    expect(audits.n).toBe(1)
  })

  it('keeps rows the official series has no observation for, and never reads a metric without a series', async () => {
    const database = setup()
    const report = await reconcileReleaseSeriesValues(database, {
      metricKeys: ['US.PCE.SA.YOY', 'US.NONFARM.SA.CHANGE'],
      nowMs: Date.parse(now),
      readSeries: async () => new Map([['2026-01', '9.9']])
    })
    expect(report.refreshed).toBe(0)
    expect(report.skipped['no-observation']).toBe(1)
    expect(report.skipped['no-series']).toBe(1)
    expect(rowOf(database, 'US.PCE.SA.YOY').values.actual).toBe('3.64887')
  })

  it('treats a failed read as an error to retry, not as "the value did not change"', async () => {
    const database = setup()
    const errors: string[] = []
    const report = await reconcileReleaseSeriesValues(database, {
      metricKeys: ['US.PCE.SA.YOY'],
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

describe('补值与回刷走同一个写入端（架构师 2026-11-25）', () => {
  it('never writes values_json by hand: the value goes through upsertCalendarStandardRow', () => {
    const source = readFileSync('products/market-intelligence/service/intelligence/macro-calendar/marketCalendarHistoricalValueFill.ts', 'utf8')
    // 第二个写入口的形态就是这个：自己 `set values_json = ?` 并且只拼 actual，
    // 会把同行的 previous / consensus 一起抹掉（采集路径修过的同一个缺陷）。
    // 只看代码，不看注释：反例是被明文记在这里的（注释里写着「原来这里直接 …」）。
    const code = source.split('\n').filter((line) => !/^\s*(\*|\/\/)/u.test(line)).join('\n')
    expect(code).not.toMatch(/set\s+values_json\s*=/iu)
    expect(source).toContain('upsertCalendarStandardRow(')
    expect(source).toContain('planCalendarStandardValueMerge(')
    expect(source).toContain('recordCalendarStandardValueAudit(')
  })

  it('keeps the other fields of the row when the historical fill supplies the actual value', async () => {
    const database = setup()
    // 这一行只有 previous、没有 actual：**补值**要补的就是这种行（回刷只管已发布行，不管它）。
    upsertCalendarStandardRow(database, {
      ...published('US.CORE_PCE.SA.YOY', '2026-09', '2026-10-29', ''),
      status: 'backfilling', valuesJson: JSON.stringify({ previous: '3.5' })
    })
    await fillHistoricalReleaseValues(database, {
      today: '2026-11-25', nowMs: Date.parse(now),
      readLatest: async (_metricKey, periodKey) => periodKey.startsWith('2026-09') ? { period: '2026-09', value: '3.66925' } : undefined
    })
    const values = rowOf(database, 'US.CORE_PCE.SA.YOY').values
    expect(values.actual).toBe('3.66925')
    // 整块替换会把这格抹掉；走唯一写入端（json_patch 语义）必须留着。
    expect(values.previous).toBe('3.5')
  })
})
