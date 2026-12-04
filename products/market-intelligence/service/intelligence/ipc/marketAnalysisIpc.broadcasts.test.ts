import { describe, expect, it, vi } from 'vitest'

import { MARKET_ANALYSIS_IPC_METHODS } from '../../../contracts/marketAnalysisIpcContracts'
import { registerMarketAnalysisIpc } from './marketAnalysisIpc'

/**
 * 时间轴的第三栏：日历播报（用户 2026-12-04 20:36）。
 *
 * 这一层只钉三件事——**读到就给这一栏**、**读不到就不给这一栏**（不是空数组）、**日报那一栏照旧**。
 * 空数组只有一个含义：这一段确实没有播报。
 */
const repository = {
  getEventGroup: () => undefined, records: { latestAttempt: () => undefined, listRuns: () => [] }, getSnapshot: () => undefined,
  getSummary: () => undefined, listTimeline: () => ({ items: [], nextCursor: null }),
  getTimelineEntry: () => undefined, getRun: () => undefined, getSummaryForRun: () => undefined, listPredictions: () => []
} as never

const registered = (sessions: Record<string, unknown>): Map<string, (payload: unknown) => unknown> => {
  const handlers = new Map<string, (payload: unknown) => unknown>()
  registerMarketAnalysisIpc((_productId, method, handler) => handlers.set(method, handler as never), repository, {}, sessions as never)
  return handlers
}

const record = {
  id: 'broadcast:1', triggerMode: 'manual' as const, tier: 'manual' as const,
  scheduledAt: '2026-12-04T13:30:00.000Z', itemCount: 12, summary: '12/04 21:30 发布 · 还有 57 分钟',
  submittedAt: '2026-12-04T12:33:00.000Z'
}

describe('时间轴的日历播报那一栏', () => {
  it('carries a recorded broadcast into the page, in the wire shape the renderer validates', async () => {
    const read = vi.fn(async () => ({ state: 'available' as const, rows: [record] }))
    const page = await registered({ readCalendarBroadcasts: read }).get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as { broadcasts?: readonly Record<string, unknown>[] }
    expect(page.broadcasts).toHaveLength(1)
    expect(page.broadcasts?.[0]).toMatchObject({
      id: 'broadcast:1', kind: 'broadcast', status: 'published', category: 'calendarBroadcast',
      occurredAt: '2026-12-04T12:33:00.000Z', safeExcerpt: '12/04 21:30 发布 · 还有 57 分钟',
      broadcastRef: { scheduledAt: '2026-12-04T13:30:00.000Z', triggerMode: 'manual', tier: 'manual', itemCount: 12 }
    })
    expect(page.broadcasts?.[0]?.analysisRunId).toBeNull()
  })

  it('omits the column when the read fails — never an empty array pretending "no broadcast"', async () => {
    const unavailable = await registered({ readCalendarBroadcasts: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'read-failed' })) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(unavailable).not.toHaveProperty('broadcasts')
    const thrown = await registered({ readCalendarBroadcasts: vi.fn(async () => { throw new Error('calendar store unreadable') }) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(thrown).not.toHaveProperty('broadcasts')
  })

  it('keeps an empty broadcast list as an empty array — that is "none in this range"', async () => {
    const page = await registered({ readCalendarBroadcasts: vi.fn(async () => ({ state: 'available' as const, rows: [] })) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as { broadcasts?: readonly unknown[] }
    expect(page.broadcasts).toEqual([])
  })

  it('leaves the daily-brief column exactly as it was', async () => {
    const page = await registered({
      readBriefings: vi.fn(async () => ({ state: 'available' as const, rows: [] })),
      readCalendarBroadcasts: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'read-failed' }))
    }).get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(page.briefings).toEqual([])
    expect(page).not.toHaveProperty('broadcasts')
  })
})
