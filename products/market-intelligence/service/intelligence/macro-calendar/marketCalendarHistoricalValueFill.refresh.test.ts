import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { fillHistoricalReleaseValues, reconcileReleaseSeriesValues, repairNumericAdmission } from './marketCalendarHistoricalValueFill'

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

/** 数值列：跨期比较只能读它——展示串两种写法（`3.3%` 与 `3.14243`）不能直接相减。 */
const numericOf = (database: DatabaseSync, metricKey: string, periodKey = '2026-09') =>
  JSON.parse(String((database.prepare(`select numeric_json from mi_calendar_events where metric_key = ? and period_key = ?`)
    .get(metricKey, periodKey) as { numeric_json: string | null }).numeric_json)) as Record<string, unknown> | null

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

  /**
   * 回刷写的是**展示串**，数值列一直是空的：于是同一序列最新一期是 `3.3%`（BEA 官方行）、
   * 被回刷的前几期是裸数 `3.14243`，而 `numeric_json` 只有前者可用——跨期比较取不到数
   * （宏观事件分析师 2026-11-27 在库里量到的形态）。修的是写入端，展示串一个字节都不改。
   */
  it('回刷补进来的值同时写数值列：展示串保持源写法，比较读 numeric_json 能取到数', async () => {
    const database = setup()
    await reconcileReleaseSeriesValues(database, {
      metricKeys: ['US.PCE.SA.YOY'],
      nowMs: Date.parse(now),
      readSeries: async () => new Map([['2026-09', '3.66925']])
    })
    expect(rowOf(database, 'US.PCE.SA.YOY').values.actual).toBe('3.66925')
    expect(numericOf(database, 'US.PCE.SA.YOY')).toMatchObject({
      state: 'available', unit: 'percent', values: { actual: 3.66925 }
    })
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

  /**
   * 补值只写 `values_json` 时，数值列停在写入方留下的 `missing`：行上明明有 0.29252，
   * 任何「与预期/与前值比」都会判成不可比（宏观事件分析师 2026-11-27 在库里量到的形态）。
   */
  it('补值补进来的 actual 同时写数值列：行上不再「有值但没准入」', async () => {
    const database = setup()
    upsertCalendarStandardRow(database, {
      ...published('US.CORE_PCE.SA.YOY', '2026-09', '2026-10-29', ''),
      status: 'backfilling', valuesJson: '{}',
      numericJson: JSON.stringify({ v: 1, state: 'missing', parserVersion: 'calendar-numeric-v1' })
    })
    await fillHistoricalReleaseValues(database, {
      today: '2026-11-25', nowMs: Date.parse(now),
      readLatest: async (_metricKey, periodKey) => periodKey.startsWith('2026-09') ? { period: '2026-09', value: '3.66925' } : undefined
    })
    expect(rowOf(database, 'US.CORE_PCE.SA.YOY').values.actual).toBe('3.66925')
    expect(numericOf(database, 'US.CORE_PCE.SA.YOY')).toMatchObject({
      state: 'available', unit: 'percent', values: { actual: 3.66925 }
    })
  })
})

/**
 * **数值列补齐**：写入端补上数值列之后，已经写进去的行不会再被写一次（回刷只在值变了时写），
 * 于是「行上有值、数值列停在 missing/unparsed」的旧行会一直留着——0.29252 就是这一形态，
 * 任何与预期/与前值的比较都会判成不可比。这一趟只补数值这一格。
 */
describe('数值列补齐（旧行只有展示串）', () => {
  const onlyRow = (database: DatabaseSync, metricKey = 'US.CORE_PCE.SA.YOY') =>
    database.prepare(`select values_json, numeric_json, observed_at, source_provider_id from mi_calendar_events
      where metric_key = ?`).get(metricKey) as
      { values_json: string; numeric_json: string | null; observed_at: string; source_provider_id: string }

  const seed = (actual: string | undefined, numericJson?: string): DatabaseSync => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, {
      ...published('US.CORE_PCE.SA.YOY', '2026-10', '2026-11-25', actual ?? ''),
      status: actual === undefined ? 'backfilling' as const : 'published' as const,
      valuesJson: actual === undefined ? '{}' : JSON.stringify({ actual }),
      ...(numericJson === undefined ? {} : { numericJson })
    })
    return database
  }

  it('有展示串、数值列停在 missing 的行补成 available，值与时刻一个字节都不动', () => {
    const database = seed('0.29252', JSON.stringify({ v: 1, state: 'missing', parserVersion: 'calendar-numeric-v1' }))
    const before = onlyRow(database)
    expect(repairNumericAdmission(database)).toEqual({ repaired: 1, skipped: 0 })
    const after = onlyRow(database)
    expect(JSON.parse(String(after.numeric_json))).toMatchObject({
      state: 'available', unit: 'percent', values: { actual: 0.29252, }, decimals: { actual: 5 }
    })
    // 只补数值这一格：值、观测时刻、来源都不许跟着变。
    expect(after.values_json).toBe(before.values_json)
    expect(after.observed_at).toBe(before.observed_at)
    expect(after.source_provider_id).toBe(before.source_provider_id)
    // 幂等：第二趟没有可补的行。
    expect(repairNumericAdmission(database)).toEqual({ repaired: 0, skipped: 0 })
  })

  it('展示串是占位（--）→ 不算修好，保持原来的 unparsed', () => {
    const database = seed('--', JSON.stringify({ v: 1, state: 'unparsed', parserVersion: 'calendar-numeric-v1' }))
    expect(repairNumericAdmission(database)).toEqual({ repaired: 0, skipped: 1 })
    expect(onlyRow(database).numeric_json).not.toContain('available')
  })

  it('只有 previous/consensus 的行不碰：没有 actual 就没有可比之物', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, {
      ...published('US.CORE_PCE.SA.YOY', '2026-10', '2026-11-25', ''),
      status: 'backfilling', valuesJson: JSON.stringify({ previous: '3.1', consensus: '3.2' }),
      numericJson: JSON.stringify({ v: 1, state: 'missing', parserVersion: 'calendar-numeric-v1' })
    })
    expect(repairNumericAdmission(database)).toEqual({ repaired: 0, skipped: 0 })
  })
})
