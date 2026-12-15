import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it, vi } from 'vitest'

import { ensureWebBackfillTables } from './marketCalendarWebBackfill'
import { ensureCalendarStandardTables } from './marketCalendarStandardTable'
import { createWebEvidenceTicks } from './macroCalendarWebEvidenceTicks'

/**
 * **值回补这一支的殿行（W7）必须真的写**（2026-12-12 真机抓到的缺口）。
 *
 * 现象：日志里每 10 分钟都在派单（18:09 `actual` not-found、18:19 `previous` not-found），
 * 但殿里一行都没有——`macroCalendarWebEvidenceTicks` 只把 `workLog` 转给了「时间补齐」那一支，
 * 值回补那一支**根本没收到写点**，于是「一次尝试一行」这条口径对自动拍子一直是空话。
 *
 * 红证：把 `workLog` 那一行转发删掉 → 本用例红（`webBackfillRecorded` 一次都没被调）。
 */
describe('取证两拍的殿行写点', () => {
  it('值回补派出一条 → 殿行写一次（带这次尝试的结果）', async () => {
    const db = new DatabaseSync(':memory:')
    ensureCalendarStandardTables(db)
    ensureWebBackfillTables(db)
    const nowMs = Date.now()
    db.prepare(`insert into mi_calendar_web_backfill
      (value_key, measure, event_key, release_at, status, attempts, next_attempt_at)
      values (?, ?, ?, ?, 'pending', 0, ?)`).run(
      'US|US.CPI.NSA.YOY|2026-11', 'actual', 'event-1',
      new Date(nowMs + 3_600_000).toISOString(), new Date(nowMs - 60_000).toISOString())

    const workLog = { webBackfillRecorded: vi.fn((_: unknown) => true) }
    const ticks = createWebEvidenceTicks({
      webBackfill: {
        database: db,
        askAnalyst: async () => ({ kind: 'not-found' as const, reason: 'no-release-page' })
      },
      workLog
    })

    await ticks.run(new AbortController().signal)

    expect(workLog.webBackfillRecorded).toHaveBeenCalledTimes(1)
    expect(workLog.webBackfillRecorded.mock.calls[0][0]).toMatchObject({
      objectKey: 'US|US.CPI.NSA.YOY|2026-11', state: 'failed', reasonCode: 'not-found'
    })
    db.close()
  })
})
