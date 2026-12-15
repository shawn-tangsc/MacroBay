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

/** 同一批播报的一次失败尝试：它只能出现在 `broadcastAttempts` 里。 */
const attempt = {
  id: 'broadcast:1:failed', occurredAt: '2026-12-04T12:32:30.000Z', triggerMode: 'manual' as const,
  tier: 'manual' as const, scheduledAt: '2026-12-04T13:30:00.000Z', itemCount: 12,
  items: ['ADP 就业人数', '非农就业人口', '失业率'],
  summary: '12/04 21:30 发布 · 还有 57 分钟', submitState: 'failed' as const, failureCode: 'channel-rejected'
}

describe('时间轴的日历播报那一栏', () => {
  it('carries a recorded broadcast into the page, in the wire shape the renderer validates', async () => {
    const read = vi.fn(async () => ({ state: 'available' as const, rows: [record], attempts: [attempt] }))
    const page = await registered({ readCalendarBroadcasts: read }).get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as { broadcasts?: readonly Record<string, unknown>[] }
    expect(page.broadcasts).toHaveLength(1)
    expect(page.broadcasts?.[0]).toMatchObject({
      id: 'broadcast:1', kind: 'broadcast', status: 'published', category: 'calendarBroadcast',
      occurredAt: '2026-12-04T12:33:00.000Z', safeExcerpt: '12/04 21:30 发布 · 还有 57 分钟',
      broadcastRef: { scheduledAt: '2026-12-04T13:30:00.000Z', triggerMode: 'manual', tier: 'manual', itemCount: 12 }
    })
    expect(page.broadcasts?.[0]?.analysisRunId).toBeNull()
  })

  it('puts attempts under their own key — a failed attempt never shows up as published', async () => {
    // 判据（Chief 2026-12-09）：页面载荷里两者是不同的键，失败尝试不在「已发布」里。
    const read = vi.fn(async () => ({ state: 'available' as const, rows: [record], attempts: [attempt] }))
    const page = await registered({ readCalendarBroadcasts: read }).get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as {
      broadcasts?: readonly Record<string, unknown>[]
      broadcastAttempts?: readonly Record<string, unknown>[]
    }
    expect(page.broadcasts?.map((row) => row.id)).toEqual(['broadcast:1'])
    expect(page.broadcastAttempts).toHaveLength(1)
    expect(page.broadcastAttempts?.[0]).toMatchObject({
      id: 'broadcast:1:failed', triggerMode: 'manual', tier: 'manual', itemCount: 12,
      items: ['ADP 就业人数', '非农就业人口', '失业率'],
      occurredAt: '2026-12-04T12:32:30.000Z', submitState: 'failed', failureCode: 'channel-rejected'
    })
    // 两个键不是同一个数组，失败那一条也没被混进已发布那一栏。
    expect(page.broadcasts).not.toBe(page.broadcastAttempts)
    expect(page.broadcasts?.map((row) => row.id)).not.toContain('broadcast:1:failed')
  })

  it('omits the column when the read fails — never an empty array pretending "no broadcast"', async () => {
    const unavailable = await registered({ readCalendarBroadcasts: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'read-failed' })) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(unavailable).not.toHaveProperty('broadcasts')
    expect(unavailable).not.toHaveProperty('broadcastAttempts')
    const thrown = await registered({ readCalendarBroadcasts: vi.fn(async () => { throw new Error('calendar store unreadable') }) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(thrown).not.toHaveProperty('broadcasts')
    expect(thrown).not.toHaveProperty('broadcastAttempts')
  })

  it('keeps an empty broadcast list as an empty array — that is "none in this range"', async () => {
    const page = await registered({ readCalendarBroadcasts: vi.fn(async () => ({ state: 'available' as const, rows: [], attempts: [] })) })
      .get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as { broadcasts?: readonly unknown[]; broadcastAttempts?: readonly unknown[] }
    expect(page.broadcasts).toEqual([])
    expect(page.broadcastAttempts).toEqual([])
  })

  it('leaves the daily-brief column exactly as it was', async () => {
    const page = await registered({
      readBriefings: vi.fn(async () => ({ state: 'available' as const, rows: [] })),
      readCalendarBroadcasts: vi.fn(async () => ({ state: 'unavailable' as const, failureCode: 'read-failed' }))
    }).get(MARKET_ANALYSIS_IPC_METHODS.listTimeline)!({}) as Record<string, unknown>
    expect(page.briefings).toEqual([])
    expect(page).not.toHaveProperty('broadcasts')
    expect(page).not.toHaveProperty('broadcastAttempts')
  })
})
