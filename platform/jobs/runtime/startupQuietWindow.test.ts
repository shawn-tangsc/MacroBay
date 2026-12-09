import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { STARTUP_QUIET_WINDOW_MS, createStartupQuietWindow } from './startupQuietWindow'

describe('启动静默窗', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('没 arm 过就一直是开的（不拦任何作业）', () => {
    const window = createStartupQuietWindow({})
    expect(window.isClosed()).toBe(false)
    expect(window.endsAt()).toBe(0)
  })

  it('arm 之后关窗 10 秒，到期自动打开', () => {
    const window = createStartupQuietWindow({})
    const armedAt = Date.now()
    window.arm()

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

  it('wait() 在窗口结束时 resolve；没 arm 过立刻 resolve', async () => {
    const idle = createStartupQuietWindow({})
    await expect(idle.wait()).resolves.toBeUndefined()

    const window = createStartupQuietWindow({})
    window.arm()
    let resolved = false
    void window.wait().then(() => { resolved = true })
    await vi.advanceTimersByTimeAsync(STARTUP_QUIET_WINDOW_MS - 1)
    expect(resolved).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(resolved).toBe(true)
  })

  it('被推迟的作业点名报出：jobId 与 untilMs', () => {
    const deferred: Array<{ jobId: string; untilMs: number }> = []
    const window = createStartupQuietWindow({ onDeferred: (info) => deferred.push(info) })
    window.arm()
    window.reportDeferred('macro-calendar.startup')

    expect(deferred).toEqual([{ jobId: 'macro-calendar.startup', untilMs: window.endsAt() }])
  })
})
