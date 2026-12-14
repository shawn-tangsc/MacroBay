import { DatabaseSync } from 'node:sqlite'

import { describe, expect, it, vi } from 'vitest'

import { createMarketCalendarAnalysisDueTable } from './marketCalendarAnalysisDueTable'
import { scanMarketCalendarReleaseAnalysis } from './marketCalendarReleaseAnalysisScanJob'
import { calendarReleaseAnalysisDedupeKey } from './calendarReleaseAnalysisIdentity'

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

  /**
   * **完成判定**（Chief 2026-11-29）：`queued` 不再只是「等」——运行成没成要回问账本。
   * 从前 `markDone` 全仓没有调用点：跑成功的首份永远停在 queued，两小时后被记成
   * window-expired，复盘也永远等不到「done」，于是 +60 那一份永远不入队。
   */
  it('运行成功 → 记 done；到 +61 分钟复盘能入队', async () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    table.insertRelease({ releaseKey, releasedAt: '2026-11-27T13:00:00.000Z' })
    const initial = table.read(releaseKey, 'initial')!
    const enqueue = vi.fn(async () => 'queued' as const)
    const outcomes: string[] = ['succeeded']
    const readRunOutcome = vi.fn(() => outcomes.shift() as 'succeeded' | 'failed' | 'pending' | undefined ?? 'pending')
    // 第一拍：到点入队（queued）。第二拍：回问账本，跑成 → done。
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt, readRunOutcome })
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt, readRunOutcome })
    expect(table.read(releaseKey, 'initial')?.status).toBe('done')

    // 复盘（发布 +60 分钟）此刻到点：首份已 done，所以它必须能入队。
    const reviewAt = '2026-11-27T14:01:00.000Z'
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => reviewAt, readRunOutcome })
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ phase: 'review' }))
    expect(table.read(releaseKey, 'review')?.status).toBe('queued')
  })

  it('运行失败 → 不记 done，复盘也不入队（没有首份就没有「跟谁比」）', async () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    table.insertRelease({ releaseKey, releasedAt: '2026-11-27T13:00:00.000Z' })
    const initial = table.read(releaseKey, 'initial')!
    const enqueue = vi.fn(async () => 'queued' as const)
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt,
      readRunOutcome: () => 'failed' })
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => '2026-11-27T14:01:00.000Z',
      readRunOutcome: () => 'failed' })
    expect(enqueue).not.toHaveBeenCalledWith(expect.objectContaining({ phase: 'review' }))
    expect(table.read(releaseKey, 'review')?.status).toBe('pending')
  })

  it('回问用的键与入队那一跳是同一个（写入口与读入口共用一份算法）', async () => {
    const table = createMarketCalendarAnalysisDueTable(new DatabaseSync(':memory:'))
    table.insertRelease({ releaseKey, releasedAt: '2026-11-27T13:00:00.000Z' })
    const initial = table.read(releaseKey, 'initial')!
    const seen: Array<{ triggerKey: string; dedupeKey: string }> = []
    // 第一拍入队；第二拍才会回问（回问只在 queued 那一支发生）。
    await scanMarketCalendarReleaseAnalysis({ table, enqueue: vi.fn(async () => 'queued' as const),
      now: () => initial.dueAt })
    await scanMarketCalendarReleaseAnalysis({ table, enqueue: vi.fn(async () => 'queued' as const),
      now: () => initial.dueAt,
      readRunOutcome: (input) => { seen.push({ triggerKey: input.triggerKey, dedupeKey: input.dedupeKey }); return 'pending' } })
    expect(seen[0]!.triggerKey).toBe('signal.macro-calendar.release-initial')
    expect(seen[0]!.dedupeKey).toBe(calendarReleaseAnalysisDedupeKey({ phase: 'initial', dueAt: initial.dueAt }))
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

/**
 * **额度码整体退役**（用户 2026-12-13，`8b2181361`：日/时额度与观察窗全去掉，六个额度码一并删，
 * 待跑表的镜像清单也随之清零）。
 *
 * 这一组原来说的是「额度拒绝是终态 → 窗口内重排、窗口外收口」。额度没了，账本不可能再产出
 * `skipped / day-budget-exhausted`，重排那一步也一起消失。现在钉住的是**退役后的契约**：
 * 哪怕真回问到 `refused` + 旧额度码（历史行），扫描方也只当「还没有答案」——不重排、不记终态，
 * 由两小时窗口过期收口。谁想照旧文档把重排分支加回来，这条先红。
 */
describe('额度码退役后：不再有「额度拒绝重排」这条终态路径', () => {
  const refusedByFormerQuota = [{ state: 'refused' as const, reasonCode: 'day-budget-exhausted' }]

  it('窗口内：不重排、也不记终态，这一行继续等', async () => {
    const { table, enqueue, initial } = setup()
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    enqueue.mockClear()

    const summary = await scanMarketCalendarReleaseAnalysis({
      table, enqueue, now: () => initial.dueAt, readRunOutcome: () => refusedByFormerQuota[0]
    })
    expect(enqueue).not.toHaveBeenCalled()
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    expect(summary.enqueued).toBe(0)
    expect(summary.skipped).toBe(0)
    // 走的是「还没有答案，等下一拍」那一支——不是终态。
    expect(summary.waiting).toBeGreaterThanOrEqual(1)
  })

  it('合并窗（interval-active）不是额度：既不重排也不记终态，等下一拍', async () => {
    const { table, enqueue, initial } = setup()
    await scanMarketCalendarReleaseAnalysis({ table, enqueue, now: () => initial.dueAt })
    enqueue.mockClear()
    const summary = await scanMarketCalendarReleaseAnalysis({
      table, enqueue, now: () => initial.dueAt,
      readRunOutcome: () => ({ state: 'refused', reasonCode: 'interval-active' })
    })
    expect(enqueue).not.toHaveBeenCalled()
    expect(table.read(releaseKey, 'initial')?.status).toBe('queued')
    expect(summary.waiting).toBeGreaterThanOrEqual(1)
    expect(summary.skipped).toBe(0)
  })
})
