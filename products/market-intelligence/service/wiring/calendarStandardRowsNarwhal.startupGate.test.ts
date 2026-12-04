import { DatabaseSync } from 'node:sqlite'

import { afterEach, describe, expect, it, vi } from 'vitest'

import { startCalendarStandardRows } from './calendarStandardRowsNarwhal'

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
    const start = (options: { waitForFirstFrame?: () => Promise<'reached' | 'timeout'> } = {}) =>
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
})
