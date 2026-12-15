import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import type { MarketCalendarEvent } from '../../../contracts/macro/marketCalendarQueryContracts'
import { selectLandedReleases } from '../signals/macroEventLandedNotifier'
import { readStandardCalendarMonth } from './marketCalendarStandardMonthRead'
import { standardRowToMarketEvent } from './marketCalendarStandardEventAdapter'
import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import {
  enqueueWebBackfill, webBackfillSnippetMaximum, withoutWebBackfillActuals, writeWebBackfillValue
} from './marketCalendarWebBackfill'

/**
 * **写回那一半的判据**（Chief 2026-12-07 的五条，逐条一条用例）：
 * ① 缺 URL → 拒写；② 已有 actual 的行不覆盖；③ 官方值到达后回补值显示让位；
 * ④ 回补值不产生偏离通知；⑤ 写回值在界面带「网上回补」标记。
 *
 * 四条边界写死在实现里，用例只证明它们真的成立（每条都附了红证做法）。
 */
const valueKey = 'US|US.CPI.NSA.YOY|2026-10'
const releaseAt = '2026-10-15T12:30:00.000Z'

function openDatabase(): DatabaseSync {
  const database = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(database)
  upsertCalendarStandardRow(database, {
    countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10',
    scheduledDate: '2026-10-15', scheduledAt: releaseAt, timePrecision: 'minute',
    status: 'published',
    valuesJson: JSON.stringify({ consensus: '2.9%', previous: '2.7%' }),
    sourceProviderId: 'narwhal', sourceEventId: 'release-1', parserVersion: 'test-v1',
    observedAt: '2026-10-15T12:31:00.000Z', firstSeenAt: '2026-10-15T12:31:00.000Z',
    dataObservedAt: '2026-10-15T12:31:00.000Z', eventType: 'economic-indicator'
  })
  enqueueWebBackfill(database, [{
    valueKey, eventKey: 'event-1', releaseAt, measure: 'actual', status: 'pending', attempts: 0,
    nextAttemptAt: '2026-10-15T12:40:00.000Z'
  }])
  return database
}

const webValue = (database: DatabaseSync): Readonly<Record<string, unknown>> =>
  database.prepare(`select values_json, web_backfill_json from mi_calendar_events
    where country_code = 'US' and metric_key = 'US.CPI.NSA.YOY' and period_key = '2026-10'`).get() as Record<string, unknown>

const readEvent = (database: DatabaseSync): MarketCalendarEvent => {
  const [row] = readStandardCalendarMonth(database, { month: '2026-10' })
  expect(row).toBeDefined()
  return standardRowToMarketEvent(row!, { locale: 'zh', resolveTitle: () => 'CPI 年率' })
}

describe('网上回补写回', () => {
  it('写回成功：回补值进单独一列，源值一字不动，审计与队列各留一行', () => {
    const database = openDatabase()
    const before = webValue(database)
    const result = writeWebBackfillValue(database, {
      valueKey, measure: 'actual', releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/news.release/cpi.nr0.htm', fetchedAt: '2026-10-15T12:41:00.000Z',
      snippet: 'The Consumer Price Index rose 3.1 percent over the last 12 months.'
    })
    expect(result).toEqual({ ok: true })
    const after = webValue(database)
    // 源值不动（合进去就是编值），回补值在它自己那一列
    expect(after.values_json).toBe(before.values_json)
    expect(JSON.parse(String(after.web_backfill_json))).toMatchObject({
      actual: { value: '3.1%', provider: 'agent-web', domain: 'www.bls.gov', fetchedAt: '2026-10-15T12:41:00.000Z' }
    })
    // 每次尝试一行审计；队列行标成 found（成功也要留一行）
    const attempts = database.prepare(`select result, domain from mi_calendar_web_backfill_attempt`).all() as
      { result: string; domain: string }[]
    expect(attempts).toEqual([{ result: 'found', domain: 'www.bls.gov' }])
    expect(database.prepare(`select status, source_url, fetched_at from mi_calendar_web_backfill`).get())
      .toMatchObject({ status: 'found', source_url: 'https://www.bls.gov/news.release/cpi.nr0.htm' })
    database.close()
  })

  it('① 缺 URL → 拒写，并记一行写清原因的审计（红证：去掉 URL 校验 → 这一条写进去了）', () => {
    const database = openDatabase()
    const result = writeWebBackfillValue(database, {
      valueKey, measure: 'actual', releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: '   ', fetchedAt: '2026-10-15T12:41:00.000Z', snippet: 'CPI rose 3.1 percent.'
    })
    expect(result).toEqual({ ok: false, reason: 'missing-source-url' })
    expect(webValue(database).web_backfill_json).toBeNull()
    const attempts = database.prepare(`select result from mi_calendar_web_backfill_attempt`).all() as { result: string }[]
    expect(attempts.map((row) => row.result)).toEqual(['missing-source-url'])
    database.close()
  })

  it('来源四项缺一不可：类型 / 抓取时刻 / 片段各拒一次（片段超 280 字也拒）', () => {
    const database = openDatabase()
    const base = {
      valueKey, measure: 'actual' as const, releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z', snippet: 'CPI rose 3.1 percent.'
    }
    expect(writeWebBackfillValue(database, { ...base, sourceType: 'official' }))
      .toEqual({ ok: false, reason: 'source-type-not-agent-web' })
    expect(writeWebBackfillValue(database, { ...base, fetchedAt: '2026-10-15 12:41' }))
      .toEqual({ ok: false, reason: 'invalid-fetched-at' })
    expect(writeWebBackfillValue(database, { ...base, snippet: '   ' }))
      .toEqual({ ok: false, reason: 'missing-snippet' })
    expect(writeWebBackfillValue(database, { ...base, snippet: 'x'.repeat(webBackfillSnippetMaximum + 1) }))
      .toEqual({ ok: false, reason: 'snippet-too-long' })
    expect(webValue(database).web_backfill_json).toBeNull()
    database.close()
  })

  it('② 已有源值的那一格不覆盖（红证：去掉 value-present 判据 → 源值被回补值盖掉）', () => {
    const database = openDatabase()
    // 先让官方 actual 落地
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10',
      scheduledDate: '2026-10-15', scheduledAt: releaseAt, timePrecision: 'minute', status: 'published',
      valuesJson: JSON.stringify({ actual: '3.0%', consensus: '2.9%' }),
      sourceProviderId: 'narwhal', sourceEventId: 'release-1', parserVersion: 'test-v1',
      observedAt: '2026-10-15T12:31:00.000Z', firstSeenAt: '2026-10-15T12:31:00.000Z',
      dataObservedAt: '2026-10-15T12:35:00.000Z', eventType: 'economic-indicator'
    })
    const before = webValue(database)
    const result = writeWebBackfillValue(database, {
      valueKey, measure: 'actual', releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z', snippet: 'CPI rose 3.1 percent.'
    })
    expect(result).toEqual({ ok: false, reason: 'value-present' })
    expect(webValue(database)).toEqual(before)
    database.close()
  })

  it('③ 官方值到达后显示让位：回补值不再被采用，且「网上回补」标记消失', () => {
    const database = openDatabase()
    writeWebBackfillValue(database, {
      valueKey, measure: 'actual', releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z', snippet: 'CPI rose 3.1 percent.'
    })
    const withBackfill = readEvent(database)
    expect(withBackfill.providerActual?.displayValue).toBe('3.1%')
    expect(withBackfill.valueSources?.actual).toBe('web-backfill')
    expect(withBackfill.webBackfill?.actual?.domain).toBe('www.bls.gov')
    // 官方值后到：显示切回官方，回补标记消失（列还在——不删，只是不再采用）
    upsertCalendarStandardRow(database, {
      countryCode: 'US', metricKey: 'US.CPI.NSA.YOY', periodKey: '2026-10',
      scheduledDate: '2026-10-15', scheduledAt: releaseAt, timePrecision: 'minute', status: 'published',
      valuesJson: JSON.stringify({ actual: '3.0%', consensus: '2.9%' }),
      sourceProviderId: 'narwhal', sourceEventId: 'release-1', parserVersion: 'test-v1',
      observedAt: '2026-10-15T12:31:00.000Z', firstSeenAt: '2026-10-15T12:31:00.000Z',
      dataObservedAt: '2026-10-15T12:50:00.000Z', eventType: 'economic-indicator'
    })
    const official = readEvent(database)
    expect(official.providerActual?.displayValue).toBe('3.0%')
    expect(official.valueSources?.actual).toBeUndefined()
    expect(official.webBackfill).toBeUndefined()
    expect(webValue(database).web_backfill_json).not.toBeNull()
    database.close()
  })

  it('④ 回补值不产生偏离通知：造一条会触发的偏离，过滤后一条落地都不选（红证：去掉过滤 → 选中 1 条）', () => {
    const asOf = '2026-10-15T12:45:00.000Z'
    const event = (source: 'source' | 'web-backfill'): MarketCalendarEvent => ({
      eventKey: 'event-1', observationKey: 'US.CPI.RELEASE.2026-M10', title: 'CPI 年率', countryCode: 'US',
      eventType: 'economic-indicator', importance: 'high', scheduledAt: releaseAt,
      // 3.1% vs 2.9%：超出偏离阈值，若无过滤会进通知
      consensus: { displayValue: '2.9%' }, providerPrevious: { displayValue: '2.7%' },
      providerActual: { displayValue: '3.1%' }, valueSources: { actual: source },
      source: 'Narwhal', sourceObservedAt: asOf, coverage: 'observed-unverified'
    })
    const selected = selectLandedReleases(withoutWebBackfillActuals([event('web-backfill')]), asOf)
    expect(selected.landings).toEqual([])
    // 同一条发布、同一组数，来源是官方的那次照常进通知（证明过滤的不是「这条发布」而是「这一档来源」）
    expect(selectLandedReleases(withoutWebBackfillActuals([event('source')]), asOf).landings).toHaveLength(1)
  })

  it('⑤ 写回值参与显示与预期差，并带「网上回补 · 域名」标记', () => {
    const database = openDatabase()
    writeWebBackfillValue(database, {
      valueKey, measure: 'actual', releaseAt, value: '3.1%', sourceType: 'agent-web',
      sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z', snippet: 'CPI rose 3.1 percent.'
    })
    const event = readEvent(database)
    // 值显示在同一字段里（不新增第二个 actual），标记在来源那一块
    expect(event.providerActual?.displayValue).toBe('3.1%')
    expect(event.consensus?.displayValue).toBe('2.9%')
    expect(event.valueSources?.actual).toBe('web-backfill')
    expect(event.webBackfill?.actual).toMatchObject({
      domain: 'www.bls.gov', sourceUrl: 'https://www.bls.gov/cpi', fetchedAt: '2026-10-15T12:41:00.000Z'
    })
    database.close()
  })
})
