import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { enqueueWebBackfill, webBackfillAlternates, writeWebBackfillValue } from './marketCalendarWebBackfill'

/**
 * **共识回补的写侧判据**（Chief 契约 §2.3/§2.4，用户 2026-12-10）：
 * ① 已有源共识 → 网上值不覆盖（先到的仍是显示值）；
 * ② 后来又抓到一个不同的数 → 有效值不变，但**并列**成替代值（读者自己看，不替他选）；
 * ③ 与有效值相同的尝试不并列（那不是冲突，是同一条事实抓到两次）。
 *
 * 红证 A3：让 `writeWebBackfillValue` 在 value-present 时照写 → 第一条用例红（源共识被顶掉）。
 * 红证 A4：清掉 attempt 的 value_display/source_url → 第二条用例红（并列 0 条）。
 */
const valueKey = 'US|US.CPI.NSA.YOY|2026-10'
const releaseAt = '2026-10-15T12:30:00.000Z'

function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  // 源已经给了共识 2.9%：网上抓来的数只能并列，不能覆盖它。
  upsertCalendarStandardRow(database, {
    countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10',
    scheduledDate: '2026-10-15', scheduledAt: releaseAt, timePrecision: 'minute',
    status: 'published', valuesJson: JSON.stringify({ consensus: '2.9%' }),
    sourceProviderId: 'narwhal', sourceEventId: 'release-1', parserVersion: 'test-v1',
    observedAt: '2026-10-15T12:31:00.000Z', firstSeenAt: '2026-10-15T12:31:00.000Z', eventType: 'economic-indicator'
  })
  enqueueWebBackfill(database, [{
    valueKey, eventKey: 'event-1', releaseAt, measure: 'consensus', status: 'pending', attempts: 0,
    nextAttemptAt: '2026-10-14T12:30:00.000Z'
  }])
  return database
}

const write = (database: DatabaseSync, value: string, url: string, fetchedAt: string) => writeWebBackfillValue(database, {
  valueKey, measure: 'consensus', releaseAt, value, sourceType: 'agent-web',
  sourceUrl: url, fetchedAt, snippet: 'consensus column',
  // 审计行以 `attempted_at` 做主键的一段：两次抓取必须带各自那一拍的时刻，不能都取「现在」。
  attemptedAt: fetchedAt
})

describe('共识回补：不覆盖源值，抓到不同数时并列', () => {
  it('源已有共识：网上值被拒（value-present），源值一字不动（A3）', () => {
    const database = openDatabase()
    const result = write(database, '3.0%', 'https://www.investing.com/economic-calendar/cpi-733',
      '2026-10-14T13:00:00.000Z')
    expect(result).toEqual({ ok: false, reason: 'value-present' })
    const row = database.prepare(`select values_json, web_backfill_json from mi_calendar_events
      where country_code = 'US' and metric_key = 'US.CPI.NSA.YOY' and period_key = '2026-10'`).get() as
      { values_json: string; web_backfill_json: string | null }
    expect(JSON.parse(row.values_json).consensus).toBe('2.9%')
    expect(row.web_backfill_json ?? '{}').not.toContain('3.0%')
    // 但被拒的那个数没丢：它就是并列里的替代值。
    expect(webBackfillAlternates(database, { valueKey, measure: 'consensus', effective: '2.9%' }))
      .toEqual([{ value: '3.0%', domain: 'www.investing.com', sourceUrl: 'https://www.investing.com/economic-calendar/cpi-733',
        fetchedAt: expect.any(String) }])
  })

  it('两个不同的数 → 并列两条，有效值不变（A4）', () => {
    const database = openDatabase()
    write(database, '3.0%', 'https://www.investing.com/economic-calendar/cpi-733', '2026-10-14T13:00:00.000Z')
    write(database, '2.8%', 'https://tradingeconomics.com/united-states/inflation-cpi', '2026-10-14T14:00:00.000Z')
    const alternates = webBackfillAlternates(database, { valueKey, measure: 'consensus', effective: '2.9%' })
    expect(alternates.map((alternate) => alternate.value)).toEqual(['2.8%', '3.0%'])
    expect(alternates.map((alternate) => alternate.domain ?? '')).toEqual(['tradingeconomics.com', 'www.investing.com'])
  })

  it('与有效值相同的尝试不并列（不是冲突）', () => {
    const database = openDatabase()
    write(database, '2.9%', 'https://www.investing.com/economic-calendar/cpi-733', '2026-10-14T13:00:00.000Z')
    expect(webBackfillAlternates(database, { valueKey, measure: 'consensus', effective: '2.9%' })).toEqual([])
  })
})
