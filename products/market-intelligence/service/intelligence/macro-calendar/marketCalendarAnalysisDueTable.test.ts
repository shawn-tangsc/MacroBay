import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'

import { analysisBudgetPolicy, budgetObservation } from '../analysis/analysisBudgetPolicy'

import {
  createMarketCalendarAnalysisDueTable,
  marketCalendarAnalysisBudgetSkipReasons,
  decideDueAction,
  eventKeyOfReleaseKey,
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

  /**
   * 判定时用的门槛随行走（Chief 2026-11-28）：显示时读不到代码里今天的常量，
   * 所以「超过 0.2pp」这半句只能来自判定那一刻记下的数。
   */
  it('keeps the trigger basis numbers with the row, and never stores an enum in them', () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    table.insertRelease({
      releaseKey: 'US.CPI|2026-10|2026-11-27', releasedAt: '2026-11-27T13:00:00.000Z',
      triggerBasis: { thresholdPp: 0.2, observedPp: 2.1 }
    })
    expect(table.read('US.CPI|2026-10|2026-11-27', 'initial')?.triggerBasis).toEqual({ thresholdPp: 0.2, observedPp: 2.1 })
    expect(table.listOpen().every((row) => row.triggerBasis?.thresholdPp === 0.2)).toBe(true)
    // 枚举不进数字组：塞一个字符串进来就抛错，不许静默变成「没有门槛」。
    expect(() => table.insertRelease({
      releaseKey: 'US.CPI|2026-10|2026-11-28', releasedAt: '2026-11-28T13:00:00.000Z',
      triggerBasis: { tier: 'one' } as never
    })).toThrow(/trigger-basis/)
  })

  it('adds the trigger basis column to a table created before it existed', () => {
    const database = new DatabaseSync(':memory:')
    // 老库形态：五列，没有 trigger_basis_json。
    database.exec(`CREATE TABLE mi_market_calendar_analysis_due (
      release_key TEXT NOT NULL, phase TEXT NOT NULL, due_at TEXT NOT NULL, status TEXT NOT NULL,
      skip_reason TEXT, PRIMARY KEY (release_key, phase))`)
    database.prepare("INSERT INTO mi_market_calendar_analysis_due VALUES (?, 'initial', ?, 'pending', NULL)")
      .run('old|2026-10|2026-11-01', '2026-11-01T13:15:00.000Z')
    const table = createMarketCalendarAnalysisDueTable(database)
    expect(table.read('old|2026-10|2026-11-01', 'initial')?.triggerBasis).toBeUndefined()
    table.insertRelease({ releaseKey: 'new|2026-11|2026-11-27', releasedAt: '2026-11-27T13:00:00.000Z',
      triggerBasis: { thresholdPp: 0.2, observedPp: 0.4 } })
    expect(table.read('new|2026-11|2026-11-27', 'initial')?.triggerBasis).toEqual({ thresholdPp: 0.2, observedPp: 0.4 })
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

describe('eventKeyOfReleaseKey', () => {
  it('reads back exactly the event key the identity builder put in', () => {
    // 往返相等：构造与解析必须同一份格式知识，任何一边改格式，这里先红。
    const releaseKey = marketCalendarAnalysisReleaseKey({ eventKey: 'US.CPI.RELEASE.2026-M08', periodKey: '2026-M08', firstScheduledDate: '2026-08-01' })
    expect(eventKeyOfReleaseKey(releaseKey)).toBe('US.CPI.RELEASE.2026-M08')
    expect(eventKeyOfReleaseKey(marketCalendarAnalysisReleaseKey({ eventKey: 'usd', periodKey: '2026-M10', firstScheduledDate: '2026-10-01' }))).toBe('usd')
  })

  it('answers undefined for a key without the three parts', () => {
    expect(eventKeyOfReleaseKey('')).toBeUndefined()
    expect(eventKeyOfReleaseKey('|2026-M10|2026-10-01')).toBeUndefined()
    expect(eventKeyOfReleaseKey('no-separators')).toBeUndefined()
  })
})

/**
 * 待跑表里的额度码是**镜像**，不是第二份定义（不 import 分析层是为了不造循环依赖）。
 * 镜像会漂：分析侧改一个码，这里没人改，页面上就永远落一个谁也认不出的理由。
 */
describe('额度拒绝码与预算策略一致', () => {
  it('镜像清单与分析侧的额度码逐个对得上', () => {
    const fromPolicy = [
      analysisBudgetPolicy.reasonCodes.daily,
      analysisBudgetPolicy.reasonCodes.hourly,
      analysisBudgetPolicy.reasonCodes.dailyGlobal,
      analysisBudgetPolicy.reasonCodes.moduleDaily,
      budgetObservation.reasonCode
    ].sort()
    expect([...marketCalendarAnalysisBudgetSkipReasons].sort()).toEqual(fromPolicy)
    // 合并窗不是额度：它在两边都不许被当成终态理由。
    expect([...marketCalendarAnalysisBudgetSkipReasons] as string[]).not.toContain(analysisBudgetPolicy.reasonCodes.interval)
  })
})
