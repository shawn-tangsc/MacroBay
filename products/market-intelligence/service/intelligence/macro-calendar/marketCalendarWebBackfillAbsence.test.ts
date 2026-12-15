import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { ensureCalendarStandardTables, upsertCalendarStandardRow } from './marketCalendarStandardTable'
import { enqueueWebMetadata, ensureWebMetadataTable } from './marketCalendarWebMetadata'
import { ensureWebBackfillTables } from './marketCalendarWebBackfill'
import {
  isRetryableAbsence, requeueWebBackfillAbsences, webBackfillTerminalResult
} from './marketCalendarWebBackfillAbsence'

/**
 * **「没手段」是可重试态、`attempts-exhausted` 才是终态**（2026-12-10 真机）：
 * `searchWeb` 透传修好后，真库里 6~8 条早先被写成 `unavailable / no-means` 的行再也不会被派，
 * 读者的「补今天缺的」看起来像没反应。这里钉住分档判据与存量治愈（幂等）。
 */
function database(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  ensureCalendarStandardTables(db)
  upsertCalendarStandardRow(db, {
    countryCode: 'US', metricKey: 'US.MORTGAGE_RATE_15Y', periodKey: '2026-12', scheduledDate: '2026-12-11',
    firstScheduledDate: '2026-12-11', timePrecision: 'date', status: 'scheduled', valuesJson: '{}',
    valueState: 'missing', identityKind: 'code', sourceProviderId: 'macro-calendar-narwhal-economic-data',
    sourceEventId: 'mortgage', parserVersion: 'v1', observedAt: '2026-12-10T00:00:00.000Z',
    firstSeenAt: '2026-12-10T00:00:00.000Z', eventType: 'economic-indicator'
  })
  ensureWebMetadataTable(db)
  ensureWebBackfillTables(db)
  enqueueWebMetadata(db, [
    { eventKey: 'US|US.MORTGAGE_RATE_15Y|2026-12|2026-12-11', field: 'official-source',
      metricKey: 'US.MORTGAGE_RATE_15Y', status: 'pending', attempts: 1,
      nextAttemptAt: '2026-12-09T00:00:00.000Z', enqueuedAt: '2026-12-09T00:00:00.000Z' }
  ])
  db.prepare(`insert into mi_calendar_web_backfill
    (value_key, measure, event_key, release_at, status, attempts, next_attempt_at)
    values (?, 'consensus', ?, ?, 'pending', 1, ?)`)
    .run('US|US.MORTGAGE_RATE_15Y|2026-12', 'US|US.MORTGAGE_RATE_15Y|2026-12|consensus',
      '2026-12-11T00:00:00.000Z', '2026-12-09T00:00:00.000Z')
  return db
}

describe('webBackfillAbsence: 没手段 vs 真的不能再试', () => {
  it('判据：四档没手段（含历史遗留 no-means）可重试；次数用满与手填过不可', () => {
    for (const result of ['no-means', 'host-hook-missing', 'search-disabled', 'not-authorized',
      'provider-not-ready']) {
      expect(isRetryableAbsence('unavailable', result), result).toBe(true)
    }
    expect(isRetryableAbsence('unavailable', webBackfillTerminalResult)).toBe(false)
    expect(isRetryableAbsence('unavailable', 'user-edited-present')).toBe(false)
    // 不是 unavailable 的行不归这一档管（pending 本来就会到点）。
    expect(isRetryableAbsence('pending', 'no-means')).toBe(false)
    expect(isRetryableAbsence('found', 'no-means')).toBe(false)
  })

  it('存量治愈：no-means 的重开成 pending（attempts 不动），attempts-exhausted 一条不动；重跑 0 行', () => {
    const db = database()
    // 入队函数按 0 落库；这里把两条存量改成「试过 1~6 次之后没手段」的真机形状。
    db.prepare(`update mi_calendar_web_metadata set attempts = 1`).run()
    // 两张表各造一档：一张 no-means、一张次数用满。
    db.prepare(`update mi_calendar_web_metadata set status = 'unavailable', last_result = 'host-hook-missing'`).run()
    db.prepare(`update mi_calendar_web_backfill set status = 'unavailable', last_result = 'no-means'`).run()
    db.prepare(`insert into mi_calendar_web_backfill
      (value_key, measure, event_key, release_at, status, attempts, next_attempt_at, last_result)
      values (?, 'actual', ?, ?, 'unavailable', 6, ?, 'attempts-exhausted')`)
      .run('US|US.CPI.NSA.YOY|2026-11', 'US|US.CPI.NSA.YOY|2026-11|actual',
        '2026-12-10T13:30:00.000Z', '2026-12-10T13:40:00.000Z')

    const first = requeueWebBackfillAbsences(db, { nowMs: Date.parse('2026-12-10T16:54:00.000Z') })
    expect(first).toEqual({ backfill: 1, metadata: 1 })
    expect(db.prepare(`select status, attempts, next_attempt_at from mi_calendar_web_metadata`).get())
      .toMatchObject({ status: 'pending', attempts: 1, next_attempt_at: '2026-12-10T16:54:00.000Z' })
    expect(db.prepare(`select status, attempts from mi_calendar_web_backfill where measure = 'consensus'`).get())
      .toMatchObject({ status: 'pending', attempts: 1 })
    // 真终态一条不动。
    expect(db.prepare(`select status, last_result from mi_calendar_web_backfill where measure = 'actual'`).get())
      .toMatchObject({ status: 'unavailable', last_result: 'attempts-exhausted' })
    // 幂等：再跑一次不受影响。
    expect(requeueWebBackfillAbsences(db, { nowMs: Date.parse('2026-12-10T16:55:00.000Z') }))
      .toEqual({ backfill: 0, metadata: 0 })
    db.close()
  })
})
