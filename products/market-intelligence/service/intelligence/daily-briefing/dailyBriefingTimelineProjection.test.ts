import { describe, expect, it, vi } from 'vitest'

import type { DailyBriefingAttemptRecord } from '../../../contracts/dailyBriefing'
import type { DailyBriefingPeriodRun } from './dailyBriefingServiceContracts'
import { readBriefingTimeline } from './dailyBriefingTimelineProjection'

/**
 * 只读时间轴投影（给「十二生肖殿」用）。判据三条，全是这次需求点出来的：
 * 1. 一期一行——中英两版不拆两行；
 * 2. 「读失败」与「这段时间没有日报」**不是同一个返回值**；
 * 3. 方向与原因码就近出：方向取运行记录那一列，原因取最新那次失败尝试，不现算。
 */
const run = (overrides: Partial<DailyBriefingPeriodRun> = {}): DailyBriefingPeriodRun => ({
  date: '2026-12-03', periodId: 'default', locale: 'zh-CN', expectedLocales: ['zh-CN'],
  primaryRequested: 'zh-CN', primaryUsed: 'zh-CN', snapshotId: 's', snapshotHash: 'h',
  contentVersion: 1, writingRounds: 1, direction: 'bearish', editionRows: [],
  state: 'published', startedAt: '2026-12-03T00:30:00.000Z', finishedAt: '2026-12-03T00:32:48.000Z',
  ...overrides
})

const attempt = (overrides: Partial<DailyBriefingAttemptRecord> = {}): DailyBriefingAttemptRecord => ({
  attemptNo: 1, state: 'failed', failureCode: 'missing-trading-day-date',
  startedAt: '2026-12-03T00:30:00.000Z', finishedAt: '2026-12-03T00:32:00.000Z',
  ...overrides
} as DailyBriefingAttemptRecord)

const ports = (runs: readonly DailyBriefingPeriodRun[], attempts: readonly DailyBriefingAttemptRecord[] = []) => ({
  listPeriodRuns: vi.fn(async () => runs),
  listAttempts: vi.fn(async () => attempts)
})

describe('日报时间轴投影', () => {
  it('一期一行：同一期的中英两次运行合成一行，取出了版次的那条', async () => {
    const result = await readBriefingTimeline(ports([
      run({ locale: 'zh-CN', date: '2026-12-03', periodId: 'default' }),
      run({ locale: 'en-US', date: '2026-12-03', periodId: 'default', finishedAt: '2026-12-03T00:33:00.000Z' })
    ]), { from: '2026-12-01', to: '2026-12-03' })
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.rows).toHaveLength(1)
    expect(result.rows[0]).toMatchObject({ date: '2026-12-03', periodId: 'default', status: 'ready', direction: 'bearish' })
  })

  it('失败那一期：状态 failed、带具名原因码、没有 direction 以外的编造', async () => {
    const result = await readBriefingTimeline(
      ports([run({ state: 'failed', finishedAt: '2026-12-03T00:32:00.000Z' })], [attempt()]),
      { from: '2026-12-03', to: '2026-12-03' }
    )
    expect(result.state).toBe('available')
    if (result.state !== 'available') return
    expect(result.rows[0]).toMatchObject({ status: 'failed', failedReason: 'missing-trading-day-date' })
    expect(result.rows[0]?.completedAt).toBe('2026-12-03T00:32:00.000Z')
  })

  it('成功那一期不给 failedReason（不把「没有原因」写成空串）', async () => {
    const result = await readBriefingTimeline(ports([run()]), { from: '2026-12-03', to: '2026-12-03' })
    if (result.state !== 'available') return expect.fail('expected available')
    expect(result.rows[0]).not.toHaveProperty('failedReason')
  })

  it('这段时间确实没有日报：available + 空数组（不是错误）', async () => {
    const result = await readBriefingTimeline(ports([]), { from: '2026-12-01', to: '2026-12-03' })
    expect(result).toEqual({ state: 'available', rows: [] })
  })

  it('读库失败：unavailable + 原因码，绝不返回空数组冒充「没有」', async () => {
    const result = await readBriefingTimeline({
      listPeriodRuns: vi.fn(async () => { throw new Error('disk I/O error') }),
      listAttempts: vi.fn(async () => [])
    }, { from: '2026-12-01', to: '2026-12-03' })
    expect(result).toMatchObject({ state: 'unavailable', failureCode: 'timeline-unavailable' })
    if (result.state !== 'unavailable') return
    expect(result.detail).toContain('disk I/O error')
    expect(result).not.toHaveProperty('rows')
  })

  it('最新的在前', async () => {
    const result = await readBriefingTimeline(ports([
      run({ date: '2026-12-01', finishedAt: '2026-12-01T00:32:00.000Z' }),
      run({ date: '2026-12-03', finishedAt: '2026-12-03T00:32:00.000Z' })
    ]), { from: '2026-12-01', to: '2026-12-03' })
    if (result.state !== 'available') return expect.fail('expected available')
    expect(result.rows.map((row) => row.date)).toEqual(['2026-12-03', '2026-12-01'])
  })

  it('原因读不到时说 reason-unreadable，不编一个具体码', async () => {
    const failing = {
      listPeriodRuns: vi.fn(async () => [run({ state: 'failed' })]),
      listAttempts: vi.fn(async () => { throw new Error('attempt table unreadable') })
    }
    const result = await readBriefingTimeline(failing, { from: '2026-12-03', to: '2026-12-03' })
    if (result.state !== 'available') return expect.fail('expected available')
    expect(result.rows[0]?.failedReason).toBe('reason-unreadable')
  })
})
