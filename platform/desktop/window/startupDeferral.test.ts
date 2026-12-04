import { describe, expect, it, vi } from 'vitest'

import { deferUntilAfterFirstFrame, startupDeferralPolicy } from './startupDeferral'

/** 真时钟延迟在用例里不可接受：全部用注入的 `schedule` + `now`，不做 sleep。 */
function harness() {
  const scheduled: Array<{ delayMs: number; run: () => void }> = []
  let clock = 0
  return {
    scheduled,
    schedule: (delayMs: number, run: () => void) => { scheduled.push({ delayMs, run }) },
    now: () => clock,
    advance: (ms: number) => { clock += ms },
    flushDelay: () => { const next = scheduled.shift(); next?.run() }
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

describe('deferUntilAfterFirstFrame', () => {
  /* 2026-12-04：启动迁移（值修订盘点 9.6 秒 + 0xrouter 回填 12.9 秒，实测）压在首帧之前，
     `first-frame` 68.4 秒。判据是「首帧之前一条都不跑」，不是「总时长变短」。 */
  it('does not run the task before the first frame is reached', async () => {
    const gate = deferred<'reached' | 'timeout'>()
    const h = harness()
    const task = vi.fn()

    deferUntilAfterFirstFrame({ waitForFirstFrame: () => gate.promise, task, schedule: h.schedule, now: h.now })
    await Promise.resolve()

    // 首帧还没画：任务一次都不许跑，连延迟都不该排。
    expect(task).not.toHaveBeenCalled()
    expect(h.scheduled).toHaveLength(0)

    gate.resolve('reached')
    await Promise.resolve()
    await Promise.resolve()

    // 等到首帧之后还要再等一段（挂载/IPC/广播），此时仍未跑。
    expect(task).not.toHaveBeenCalled()
    expect(h.scheduled).toHaveLength(1)
    expect(h.scheduled[0]!.delayMs).toBe(startupDeferralPolicy.delayMs)

    h.flushDelay()
    await Promise.resolve()
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('still runs after the wait times out — the wait must never hang startup', async () => {
    const gate = deferred<'reached' | 'timeout'>()
    const h = harness()
    const task = vi.fn()
    const outcomes: Array<[string, number]> = []

    deferUntilAfterFirstFrame({
      waitForFirstFrame: () => gate.promise,
      task,
      onOutcome: (outcome, waitedMs) => { outcomes.push([outcome, waitedMs]) },
      schedule: h.schedule,
      now: h.now
    })
    gate.resolve('timeout')
    await Promise.resolve()
    await Promise.resolve()
    h.flushDelay()
    await Promise.resolve()

    expect(task).toHaveBeenCalledTimes(1)
    expect(outcomes[0]?.[0]).toBe('timeout')
  })

  it('treats a throwing wait as timeout and keeps the task runnable', async () => {
    const h = harness()
    const task = vi.fn()
    deferUntilAfterFirstFrame({
      waitForFirstFrame: () => Promise.reject(new Error('renderer gone')),
      task,
      schedule: h.schedule,
      now: h.now
    })
    await Promise.resolve()
    await Promise.resolve()
    h.flushDelay()
    await Promise.resolve()
    expect(task).toHaveBeenCalledTimes(1)
  })

  it('reports a throwing task through onError instead of rejecting the caller', async () => {
    const h = harness()
    const errors: unknown[] = []
    deferUntilAfterFirstFrame({
      waitForFirstFrame: () => Promise.resolve('reached'),
      task: () => { throw new Error('migration blew up') },
      onError: (error) => { errors.push(error) },
      schedule: h.schedule,
      now: h.now
    })
    await Promise.resolve()
    await Promise.resolve()
    h.flushDelay()
    await Promise.resolve()
    await Promise.resolve()
    expect(errors).toHaveLength(1)
    expect((errors[0] as Error).message).toBe('migration blew up')
  })
})
