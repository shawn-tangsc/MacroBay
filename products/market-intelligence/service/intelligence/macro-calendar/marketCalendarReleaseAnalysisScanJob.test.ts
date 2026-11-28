import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { createMarketCalendarAnalysisDueTable } from './marketCalendarAnalysisDueTable'
import { scanMarketCalendarReleaseAnalysis } from './marketCalendarReleaseAnalysisScanJob'

/**
 * 到点扫描：一分钟一拍，只查待跑小表。
 *
 * 判据不是「函数被调用了」，是**每件事只交出去一次、过窗不静默**：漏一秒，读者看到「没有那份」；
 * 多一拍，同一次发布花两次模型调用。所以这里全部走真表（内存 sqlite），不 mock 表。
 */
const releaseKey = 'US.CPI|2026-10|2026-11-27'

function setup(releasedAt = '2026-11-27T13:00:00.000Z') {
  const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
  const rows = table.insertRelease({ releaseKey, releasedAt })
  const initial = rows.find((row) => row.phase === 'initial')!
  const review = rows.find((row) => row.phase === 'review')!
  const enqueue = vi.fn(async (_input: Readonly<{ releaseKey: string; phase: string; dueAt: string }>) => 'queued' as const)
  return { table, enqueue, initial, review }
}

describe('日历发布分析的到点扫描', () => {
  it('到点就入队，并把这一行标成已交出去', async () => {
    const { table, enqueue, initial } = setup()
    const summary = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })

    expect(enqueue).toHaveBeenCalledWith({ releaseKey, phase: 'initial', dueAt: initial.dueAt })
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    expect(summary.enqueued).toBe(1)
  })

  it('晚到但还在窗口内：补跑那一份', async () => {
    const { table, enqueue, initial } = setup()
    const late = new Date(Date.parse(initial.dueAt) + 30 * 60_000).toISOString()
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => late })
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
  })

  it('过了两小时窗口：记 skipped + window-expired，不入队', async () => {
    const { table, enqueue, initial } = setup()
    const expired = new Date(Date.parse(initial.dueAt) + 3 * 60 * 60_000).toISOString()
    const summary = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => expired })

    expect(enqueue).not.toHaveBeenCalled()
    expect(summary.skipped).toBeGreaterThanOrEqual(1)
    const row = table.read(releaseKey, 'initial')
    expect(row?.status).toBe('skipped')
    // 跳过理由进自己那列，不塞进状态。
    expect(row?.skipReason).toBe('window-expired')
  })

  it('同一场同一阶段只交出去一次：第二拍不再入队', async () => {
    const { table, enqueue, initial } = setup()
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })
    const second = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })

    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(second.enqueued).toBe(0)
    expect(second.waiting).toBeGreaterThanOrEqual(1)
  })

  it('交出去之后进程被杀：过了窗口把那一行记成 skipped，不让它永远停在排队里', async () => {
    /* 只标 `queued` 不记结局的话，这一行会永远等下去——读者看到的是「一直准备中」，
       而不是「那份没跑」。所以过了窗口要从 queued 改成 skipped。 */
    const { table, enqueue, initial } = setup()
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')

    const expired = new Date(Date.parse(initial.dueAt) + 3 * 60 * 60_000).toISOString()
    const afterKill = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => expired })

    expect(afterKill.skipped).toBeGreaterThanOrEqual(1)
    const row = table.read(releaseKey, 'initial')
    expect(row?.status).toBe('skipped')
    expect(row?.skipReason).toBe('window-expired')
    // 同一条不再第二遍入队：整轮只交出去过一次。
    expect(enqueue).toHaveBeenCalledTimes(1)
  })

  it('复盘等首份：首份还没跑完就不入队', async () => {
    const { table, enqueue, review } = setup()
    const summary = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => review.dueAt })

    // 首份（+15）这时也已经到点了，所以入队的是它；复盘那一行必须还在等。
    expect(enqueue).toHaveBeenCalledTimes(1)
    expect(enqueue.mock.calls[0]![0]).toMatchObject({ phase: 'initial' })
    expect(table.read(releaseKey, 'review')?.status).toBe('pending')
    expect(summary.waiting).toBeGreaterThanOrEqual(1)
  })

  it('行上的触发门槛数字跟着车走到入队那一跳', async () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    table.insertRelease({
      releaseKey, releasedAt: '2026-11-27T13:00:00.000Z',
      triggerBasis: { thresholdPp: 0.2, observedPp: 2.1 }
    })
    const initial = table.read(releaseKey, 'initial')!
    const enqueue = vi.fn(async () => 'queued' as const)
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ triggerBasis: { thresholdPp: 0.2, observedPp: 2.1 } }))
  })

  it('表空时不入队也不报错', async () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    const enqueue = vi.fn(async () => 'queued' as const)
    const summary = await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => '2026-11-27T13:15:00.000Z' })

    expect(enqueue).not.toHaveBeenCalled()
    expect(summary).toEqual({ enqueued: 0, skipped: 0, waiting: 0 })
  })

  it('源关掉：记 source-disabled，不入队', async () => {
    const { table, enqueue, initial } = setup()
    const summary = await scanMarketCalendarReleaseAnalysis({
      table,
      enqueue,
      now: () => initial.dueAt,
      isSourceEnabled: () => false
    })

    expect(enqueue).not.toHaveBeenCalled()
    expect(summary.skipped).toBeGreaterThanOrEqual(1)
    expect(table.read(releaseKey, 'initial')?.skipReason).toBe('source-disabled')
  })
})
