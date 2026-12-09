import { describe, expect, it } from 'vitest'

import type { MarketAnalysisBroadcastAttempt } from '../../shared/ipc/marketAnalysisTimelineViews'
import { broadcastAttemptBatches, broadcastAttemptsHaveFailure } from './broadcastAttemptsModel'

/** 同一条尝试的工厂：默认已交付、对象名三条。 */
const attempt = (over: Partial<MarketAnalysisBroadcastAttempt> = {}): MarketAnalysisBroadcastAttempt => ({
  id: 'a-1',
  occurredAt: '2026-12-04T12:33:00.000Z',
  triggerMode: 'manual',
  tier: 'manual',
  scheduledAt: '2026-12-04T13:30:00.000Z',
  itemCount: 3,
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
  summary: '12/04 21:30 发布 · 还有 57 分钟',
  submitState: 'delivered',
  failureCode: null,
  ...over
})

/**
 * 「试了几次」只能从这一份判据读出来（界面设计 2026-12-09）：
 * 同一批＝同 `scheduledAt` + 同 `triggerMode`，批内按提交时刻升序、序号从 1 起。
 */
describe('播报尝试的分组与排序', () => {
  it('groups the same scheduledAt + triggerMode into one batch and numbers attempts from 1', () => {
    const batches = broadcastAttemptBatches([
      attempt({ id: 'a-late', occurredAt: '2026-12-04T12:36:00.000Z', submitState: 'failed', failureCode: 'channel-rejected' }),
      attempt({ id: 'a-early', occurredAt: '2026-12-04T12:30:00.000Z', submitState: 'failed', failureCode: 'channel-rejected' })
    ])
    expect(batches).toHaveLength(1)
    expect(batches[0]!.attempts.map((row) => [row.id, row.attemptNo])).toEqual([['a-early', 1], ['a-late', 2]])
    expect(batches[0]!.failedCount).toBe(2)
    expect(batches[0]!.deliveredCount).toBe(0)
    // 批头用的发布时刻是数据本身，不是两行里随便一行的时间。
    expect(batches[0]!.scheduledAt).toBe('2026-12-04T13:30:00.000Z')
  })

  it('keeps a manual and an automatic submission of the same instant apart', () => {
    const batches = broadcastAttemptBatches([
      attempt({ id: 'a-manual', triggerMode: 'manual', tier: 'manual' }),
      attempt({ id: 'a-auto', triggerMode: 'auto', tier: '2h', occurredAt: '2026-12-04T12:34:00.000Z' })
    ])
    expect(batches.map((batch) => batch.key).sort()).toEqual([
      '2026-12-04T13:30:00.000Z|auto', '2026-12-04T13:30:00.000Z|manual'
    ])
    expect(batches.every((batch) => batch.attempts.length === 1)).toBe(true)
  })

  it('orders batches by their latest attempt, newest first', () => {
    const batches = broadcastAttemptBatches([
      attempt({ id: 'old', scheduledAt: '2026-12-03T13:30:00.000Z', occurredAt: '2026-12-03T12:00:00.000Z' }),
      attempt({ id: 'new', scheduledAt: '2026-12-05T13:30:00.000Z', occurredAt: '2026-12-05T12:00:00.000Z' })
    ])
    expect(batches.map((batch) => batch.scheduledAt)).toEqual([
      '2026-12-05T13:30:00.000Z', '2026-12-03T13:30:00.000Z'
    ])
  })

  it('counts a batch with one failure and two deliveries, and says whether any failed', () => {
    const rows = [
      attempt({ id: 'a-1', occurredAt: '2026-12-04T12:30:00.000Z' }),
      attempt({ id: 'a-2', occurredAt: '2026-12-04T12:31:00.000Z', submitState: 'failed', failureCode: 'channel-rejected' }),
      attempt({ id: 'a-3', occurredAt: '2026-12-04T12:32:00.000Z' })
    ]
    const [batch] = broadcastAttemptBatches(rows)
    expect(batch).toMatchObject({ deliveredCount: 2, failedCount: 1 })
    expect(broadcastAttemptsHaveFailure(rows)).toBe(true)
    expect(broadcastAttemptsHaveFailure(rows.filter((row) => row.submitState === 'delivered'))).toBe(false)
  })

  it('answers an empty list for no attempts — that is "nothing was tried", not a batch', () => {
    expect(broadcastAttemptBatches([])).toEqual([])
    expect(broadcastAttemptsHaveFailure([])).toBe(false)
  })
})
