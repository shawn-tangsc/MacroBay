import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS,
  STARTUP_QUIET_RELEASE_STAGGER_MS,
  STARTUP_QUIET_WINDOW_MS,
  createStartupQuietWindow
} from './startupQuietWindow'

describe('启动静默窗', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('首帧之前也算静默期：窗口从创建起就是关的', () => {
    const window = createStartupQuietWindow({})
    expect(window.armed()).toBe(false)
    expect(window.isClosed()).toBe(true)
    expect(window.endsAt()).toBe(Date.now() + STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS)
  })

  it('首帧一直不来：到上界自动放开，后台作业不许永远挂着', () => {
    const window = createStartupQuietWindow({})
    vi.advanceTimersByTime(STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS - 1)
    expect(window.isClosed()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(window.isClosed()).toBe(false)
  })

  it('首帧到达后：窗口延到「首帧 + 10 秒」，到期自动打开', () => {
    const window = createStartupQuietWindow({})
    vi.advanceTimersByTime(3_000)
    const armedAt = Date.now()
    window.arm()

    expect(window.armed()).toBe(true)
    expect(window.isClosed()).toBe(true)
    expect(window.endsAt()).toBe(armedAt + STARTUP_QUIET_WINDOW_MS)
    vi.advanceTimersByTime(STARTUP_QUIET_WINDOW_MS)
    expect(window.isClosed()).toBe(false)
  })

  it('只 arm 一次：重载再打首帧不会把窗口无限延长', () => {
    const window = createStartupQuietWindow({})
    window.arm()
    const firstEnd = window.endsAt()
    vi.advanceTimersByTime(4_000)
    window.arm()

    expect(window.endsAt()).toBe(firstEnd)
  })

  it('同一刻排队的多个等待者必须错峰放行：不许一个 tick 把整批作业全放出去', async () => {
    const window = createStartupQuietWindow({})
    window.arm()
    const released: number[] = []
    for (let index = 0; index < 3; index += 1) {
      void window.wait().then(() => released.push(index))
    }

    // 窗口到期那一 tick 只许放行一个：30 个作业同一 tick 起跑正是要把主线程压住的那次爆发。
    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_WINDOW_MS)
    expect(released).toEqual([0])

    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_RELEASE_STAGGER_MS - 1)
    expect(released).toEqual([0])
    await vi.advanceTimersByTimeAsync(1)
    expect(released).toEqual([0, 1])

    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_RELEASE_STAGGER_MS)
    expect(released).toEqual([0, 1, 2])

    // 排空之后不许再空转：再多走几个步长，什么都不该多出来。
    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_RELEASE_STAGGER_MS * 3)
    expect(released).toEqual([0, 1, 2])
  })

  it('wait() 在窗口结束时 resolve；已经结束就立刻 resolve', async () => {
    const window = createStartupQuietWindow({})
    window.arm()
    let resolved = false
    void window.wait().then(() => { resolved = true })
    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_WINDOW_MS - 1)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(resolved).toBe(true)
    await expect(window.wait()).resolves.toBeUndefined()
  })

  it('首帧前就开始等的：首帧一到按「首帧 + 10 秒」重挂，不按创建时刻算', async () => {
    const window = createStartupQuietWindow({})
    let resolved = false
    void window.wait().then(() => { resolved = true })

    // 先走 5 秒（首帧还没来），这时 arm：结束时刻 = 现在 + 10 秒。
    await vi.advanceTimersByTimeAsync(5_000)
    expect(resolved).toBe(false)
    window.arm()
    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_WINDOW_MS - 1)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(resolved).toBe(true)
  })

  it('首帧前被推迟的作业：等首帧到了才按真实结束时刻记一行，不报偏早的上界', () => {
    const deferred: Array<{ jobId: string; untilMs: number }> = []
    const window = createStartupQuietWindow({ onDeferred: (info) => deferred.push(info) })
    window.reportDeferred('market-intelligence.collect:cryptoetf-etf-flows')
    // 首帧没到，「结束时刻」只是上界；先不说，免得读者照一个会落空的点去等。
    expect(deferred).toEqual([])

    vi.advanceTimersByTime(3_000)
    window.arm()
    expect(deferred).toEqual([{
      jobId: 'market-intelligence.collect:cryptoetf-etf-flows',
      untilMs: window.endsAt()
    }])

    window.reportDeferred('macro-calendar.startup')
    expect(deferred[1]).toEqual({ jobId: 'macro-calendar.startup', untilMs: window.endsAt() })
  })

  it('首帧一直不来：到上界把被推迟的作业报出来（结束时刻那时才不会再变）', () => {
    const deferred: Array<{ jobId: string; untilMs: number }> = []
    const window = createStartupQuietWindow({ onDeferred: (info) => deferred.push(info) })
    window.reportDeferred('market-intelligence.collect:binance-spot-market')

    vi.advanceTimersByTime(STARTUP_QUIET_PRE_FIRST_FRAME_MAX_MS - 1)
    expect(deferred).toEqual([])
    vi.advanceTimersByTime(1)
    expect(deferred).toEqual([{
      jobId: 'market-intelligence.collect:binance-spot-market',
      untilMs: window.endsAt()
    }])
  })
})
