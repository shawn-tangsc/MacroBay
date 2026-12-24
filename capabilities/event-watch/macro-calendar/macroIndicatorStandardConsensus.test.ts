import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow, type CalendarStandardRow } from './marketCalendarStandardTable'
import { readSurveyConsensusForRelease } from './macroIndicatorStandardConsensus'

const base: CalendarStandardRow = {
  countryCode: 'USA', metricKey: 'US.CORE_PCE.SA.YOY', periodKey: '2026-12',
  scheduledDate: '2027-01-28', scheduledAt: '2027-01-28T13:30:00.000Z', timePrecision: 'minute',
  status: 'scheduled', valuesJson: '{"consensus":"3.2%"}', valueState: 'missing',
  sourceProviderId: 'macro-calendar-bls', sourceEventId: 'US.CORE_PCE.RELEASE.2026-M12',
  parserVersion: 'v1', observedAt: '2026-12-25T01:00:00.000Z', firstSeenAt: '2026-12-25T01:00:00.000Z'
}

describe('日历标准行上的预期（数据商/回补共识）', () => {
  it('takes the source consensus first and keeps its observed time', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, base)
    expect(readSurveyConsensusForRelease(database, {
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-12', releaseAt: '2027-01-28T13:30:00.000Z'
    })).toEqual({ value: 3.2, asOf: '2026-12-25T01:00:00.000Z' })
  })

  it('falls back to the web-backfilled consensus when the source has none', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, {
      ...base, valuesJson: '{"actual":"3.4%"}', valueState: 'present',
      webBackfillJson: JSON.stringify({
        consensus: {
          value: '3.3%', provider: 'agent-web', sourceUrl: 'https://example.test/pce',
          fetchedAt: '2027-01-20T08:00:00.000Z', snippet: 'consensus 3.3%', domain: 'example.test'
        }
      })
    })
    expect(readSurveyConsensusForRelease(database, {
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-12', releaseAt: '2027-01-28T13:30:00.000Z'
    })).toEqual({ value: 3.3, asOf: '2027-01-20T08:00:00.000Z' })
  })

  it('returns nothing for a release that has neither consensus nor backfill', () => {
    const database = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(database)
    upsertCalendarStandardRow(database, { ...base, valuesJson: '{}', valueState: 'missing' })
    expect(readSurveyConsensusForRelease(database, {
      metricKey: 'US.CORE_PCE.SA.YOY', period: '2026-12', releaseAt: '2027-01-28T13:30:00.000Z'
    })).toBeUndefined()
  })
})
