import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { resetRendererFirstFrameForTests } from '@platform/desktop/window/rendererFirstFrame'
import { calendarStartupFirstFrameTimeoutMs, startCalendarStandardRows } from '@capabilities/event-watch'

/**
 * 启动迁移不许压在首帧之前（2026-12-04 真机：`first-frame` 68.4 秒）。
 *
 * 这一条钉的是**行为**：首帧没到，迁移的每一步日志一条都不许出现；首帧到了、延迟过了，它们
 * 照旧全部出现（一条不少，只是晚一点）。反向：把 `waitForFirstFrame` 去掉（当场跑），断言立刻红。
 */
describe('startCalendarStandardRows: 首帧门', () => {
  afterEach(() => { vi.useRealTimers() })

  function harness() {
    const scheduled: Array<{ delayMs: number; run: () => void }> = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    const database = new DatabaseSync(':memory:')
    const start = (options: { waitForFirstFrame?: () => Promise<'reached' | 'timeout'>; waitForFirstRead?: () => Promise<'reached' | 'timeout'> } = {}) =>
      startCalendarStandardRows({
        database,
        analysisDatabase: new DatabaseSync(':memory:'),
        listEffectiveMonthAsOf: () => [],
        after: Promise.resolve(),
        readFredObservationForPeriod: async () => undefined,
        fredObservations: () => ({ fetchObservations: async () => new Map() }) as never,
        log: (level, event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
        jobRuntime: { registerHandler: vi.fn(), enqueueDefinition: vi.fn(async () => undefined) } as never,
        profiles: { list: async () => [] },
        waitForFirstRead: async () => 'reached',
        ...options
      })
    return { database, logs, start, scheduled }
  }

  it('首帧没到之前一条迁移日志都不出现，到了之后全部照跑', async () => {
    vi.useFakeTimers()
    const h = harness()
    let release!: (value: 'reached') => void
    const gate = new Promise<'reached'>((resolve) => { release = resolve })

    h.start({ waitForFirstFrame: () => gate })
    // 给足微任务机会：如果实现是「当场跑」，这里就会看到迁移日志。
    for (let i = 0; i < 5; i += 1) await Promise.resolve()

    const migrationEvents = () => h.logs.filter((entry) => entry.event === 'macro-calendar.startup-migration')
    expect(migrationEvents()).toHaveLength(0)

    release('reached')
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    // 首帧到了但延迟还没到：仍然不跑（首帧之后还有挂载/订阅/广播一轮）。
    expect(migrationEvents()).toHaveLength(0)
    expect(h.logs.some((entry) => entry.event === 'macro-calendar.startup-migrations-deferred')).toBe(true)

    // 延迟到点：迁移照旧一条不少地跑完。假时钟推进，不做真 sleep（用例预算：单条 ≤ 2 秒）。
    vi.advanceTimersByTime(2_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()

    expect(migrationEvents().length).toBeGreaterThan(0)
    expect(h.logs.some((entry) => entry.event === 'macro-calendar.startup-migrations-ran')).toBe(true)
    h.database.close()
  })

  /**
   * **首帧之后还要等看板首轮读落定**（2026-12-25）：首帧只说明界面画出来了；2026-12-24 21:05 实测
   * 首帧 34.601 → 看板挂载 36.722，而「首帧 + 2 秒」的迁移 37.773 起跑 1037ms，首读被挡到 44.762。
   * 这条钉行为：首帧到了、首读信号没来，迁移一条日志都不许出现；首读落定 + 延迟之后才照跑。
   * 红证：把 `waitForFirstScreenRead` 换回只等首帧 → 推进 2 秒就出现迁移日志，本用例红。
   */
  it('首帧到了但看板首轮读没落定：迁移不跑；落定后延迟到点才跑', async () => {
    vi.useFakeTimers()
    const h = harness()
    let releaseRead!: (value: 'reached') => void
    const readGate = new Promise<'reached'>((resolve) => { releaseRead = resolve })
    h.start({ waitForFirstFrame: async () => 'reached', waitForFirstRead: () => readGate })
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    vi.advanceTimersByTime(10_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    const migrationEvents = () => h.logs.filter((entry) => entry.event === 'macro-calendar.startup-migration')
    expect(migrationEvents()).toHaveLength(0)

    releaseRead('reached')
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    expect(migrationEvents()).toHaveLength(0)
    vi.advanceTimersByTime(2_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    expect(migrationEvents().length).toBeGreaterThan(0)
    expect(h.logs.some((entry) => entry.event === 'macro-calendar.startup-first-read')).toBe(true)
    h.database.close()
  })

  /**
   * **上界必须够长**（2026-12-13 实测）：本机 `window-created → renderer-loaded` 23.42 s，
   * 而平台那份 20 秒上界会让门在首帧之前放行——迁移 1.86 秒同步块正挡在 renderer-loaded 前面。
   * 这条用例钉的是「20 秒时不许放行」：到了 20 秒仍是等待态；到 30 秒才按超时继续。
   *
   * 红证：把默认等待换回 `waitForStartupFirstFrame`（20 秒）→ 推进 20 秒就出现
   * `startup-migrations-deferred{outcome:'timeout'}`，本用例红。
   */
  it('首帧没到：20 秒时不许放行，上界到了才按超时继续', async () => {
    vi.useFakeTimers()
    resetRendererFirstFrameForTests()
    const h = harness()
    h.start()

    // 20 秒：旧上界到点。新上界下这里仍是等待态——迁移一条日志都不许有。
    vi.advanceTimersByTime(20_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    const deferred = () => h.logs.filter((entry) => entry.event === 'macro-calendar.startup-migrations-deferred')
    expect(deferred()).toHaveLength(0)
    expect(h.logs.filter((entry) => entry.event === 'macro-calendar.startup-migration')).toHaveLength(0)

    // 到自己的上界（30 秒）：按超时继续，迁移随后照跑（一条不少）。
    vi.advanceTimersByTime(calendarStartupFirstFrameTimeoutMs - 20_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    expect(deferred()[0]?.fields).toMatchObject({ outcome: 'timeout' })
    vi.advanceTimersByTime(2_000)
    for (let i = 0; i < 5; i += 1) await Promise.resolve()
    expect(h.logs.filter((entry) => entry.event === 'macro-calendar.startup-migration').length).toBeGreaterThan(0)
    h.database.close()
  })
})
