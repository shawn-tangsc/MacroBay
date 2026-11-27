import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import {
  createMarketCalendarAnalysisDueTable,
  decideDueAction,
  decideReviewAction,
  marketCalendarAnalysisDuePolicy,
  marketCalendarAnalysisReleaseKey
} from './marketCalendarAnalysisDueTable'

const releasedAt = '2026-11-27T13:30:00.000Z'
const key = marketCalendarAnalysisReleaseKey({
  eventKey: 'evt.cpi', periodKey: '2026-10', firstScheduledDate: '2026-11-27'
})

function table() {
  return createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
}

describe('marketCalendarAnalysisDueTable', () => {
  it('writes both phases at release time, each with its own due time', () => {
    /* 首份失败或被跳过时，读者该看到「那份没跑」，不是「没有那份」——所以两行一起写。 */
    const due = table()
    const rows = due.insertRelease({ releaseKey: key, releasedAt })
    expect(rows.map((row) => row.phase)).toEqual(['initial', 'review'])
    expect(due.read(key, 'initial')?.dueAt).toBe('2026-11-27T13:45:00.000Z')
    expect(due.read(key, 'review')?.dueAt).toBe('2026-11-27T14:30:00.000Z')
  })

  it('ignores a repeated write instead of moving the history', () => {
    const due = table()
    due.insertRelease({ releaseKey: key, releasedAt })
    due.insertRelease({ releaseKey: key, releasedAt: '2026-11-27T15:00:00.000Z' })
    expect(due.read(key, 'initial')?.dueAt).toBe('2026-11-27T13:45:00.000Z')
  })

  it('refuses an incomplete identity instead of merging two releases into one', () => {
    expect(() => marketCalendarAnalysisReleaseKey({ eventKey: 'evt.cpi', periodKey: '', firstScheduledDate: '2026-11-27' }))
      .toThrow(/empty-part/)
  })

  it('waits before due, enqueues at due, and expires at the far edge of the window', () => {
    const at = (now: string) => decideDueAction({ status: 'pending', dueAt: '2026-11-27T13:45:00.000Z', now })
    expect(at('2026-11-27T13:44:59.000Z').action).toBe('wait')
    expect(at('2026-11-27T13:45:00.000Z').action).toBe('enqueue')
    // 窗口两头都用 >=：整点就到点、整点就过窗，中间不留「既没跑也没记」的空档。
    const boundary = new Date(Date.parse('2026-11-27T13:45:00.000Z') + marketCalendarAnalysisDuePolicy.windowMs - 1).toISOString()
    expect(at(boundary).action).toBe('enqueue')
    expect(at(new Date(Date.parse('2026-11-27T13:45:00.000Z') + marketCalendarAnalysisDuePolicy.windowMs).toISOString()))
      .toEqual({ action: 'skip', reason: 'window-expired' })
  })

  it('skips with a closed reason when the source is off, and never re-queues a finished row', () => {
    expect(decideDueAction({
      status: 'pending', dueAt: '2026-11-27T13:45:00.000Z', now: '2026-11-27T13:50:00.000Z', sourceEnabled: false
    })).toEqual({ action: 'skip', reason: 'source-disabled' })
    expect(decideDueAction({ status: 'done', dueAt: '2026-11-27T13:45:00.000Z', now: '2026-11-27T18:00:00.000Z' }).action)
      .toBe('wait')
  })

  it('never runs the review without a finished first run', () => {
    const review = (initialStatus: 'pending' | 'queued' | 'done' | 'skipped', now = '2026-11-27T14:30:00.000Z') =>
      decideReviewAction({
        reviewStatus: 'pending', reviewDueAt: '2026-11-27T14:30:00.000Z', initialStatus, now
      })
    expect(review('done')).toEqual({ action: 'enqueue' })
    // 首份被跳过：复盘不许凭空消失，按同一闭集记 skipped。
    expect(review('skipped')).toEqual({ action: 'skip', reason: 'window-expired' })
    // 首份还在排队：复盘等它，不抢跑。
    expect(review('queued')).toEqual({ action: 'wait' })
    // 等过了自己的窗口仍然没等到首份 → skipped，而不是永远等。
    expect(review('queued', new Date(Date.parse('2026-11-27T14:30:00.000Z') + marketCalendarAnalysisDuePolicy.windowMs).toISOString()))
      .toEqual({ action: 'skip', reason: 'window-expired' })
  })

  it('keeps the status and the skip reason in two columns', () => {
    const due = table()
    due.insertRelease({ releaseKey: key, releasedAt })
    due.markSkipped(key, 'review', 'window-expired')
    const row = due.read(key, 'review')
    expect(row?.status).toBe('skipped')
    expect(row?.skipReason).toBe('window-expired')
  })

  it('lists only open rows, earliest first', () => {
    const due = table()
    due.insertRelease({ releaseKey: key, releasedAt })
    const later = marketCalendarAnalysisReleaseKey({ eventKey: 'evt.pce', periodKey: '2026-10', firstScheduledDate: '2026-11-28' })
    due.insertRelease({ releaseKey: later, releasedAt: '2026-11-28T13:30:00.000Z' })
    due.markDone(key, 'initial')

    expect(due.listOpen().map((row) => `${row.releaseKey}:${row.phase}`)).toEqual([
      `${key}:review`, `${later}:initial`, `${later}:review`
    ])
  })
})
