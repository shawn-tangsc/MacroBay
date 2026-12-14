/**
 * 「启动即拉起宿主」那道门的判据：**首帧之前一次都不 start；等到首帧（或等满 4 秒上界）之后恰好一次**。
 *
 * 反向判据（红证）：把 `startBypassEmbedHostAfterFirstFrame` 换成直接 `start()`，
 * 第一条用例立刻红——那就是 2026-12-13 量到的形状（子进程 15.47 秒全压在首帧前面）。
 */
import { describe, expect, it } from 'vitest'

import { STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS, STARTUP_HOST_STAGGER_MS, startBypassEmbedHostAfterFirstFrame, startHostAfterPresetSync } from './bypassEmbedStartupStart'

function deferred(): { promise: Promise<'reached'>; resolve: () => void } {
  let resolve!: () => void
  const promise = new Promise<'reached'>((done) => { resolve = () => done('reached') })
  return { promise, resolve }
}

describe('启动拉起宿主：等首帧再起（2026-12-13：子进程 15.47 秒压在首帧前）', () => {
  it('首帧之前一次都不 start；首帧 + 2 秒后恰好一次', async () => {
    const firstFrame = deferred()
    let starts = 0
    const scheduled: number[] = []
    startBypassEmbedHostAfterFirstFrame({
      start: () => { starts += 1 },
      getMainWindow: () => ({}),
      log: () => undefined,
      waitForFirstFrame: () => firstFrame.promise,
      schedule: (delayMs, run) => { scheduled.push(delayMs); setTimeout(run, 0) }
    })
    await Promise.resolve()
    expect(starts).toBe(0)

    firstFrame.resolve()
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(starts).toBe(1)
    expect(scheduled).toEqual([STARTUP_HOST_STAGGER_MS])
  })

  it('等满了就直接起：不再叠 2 秒错峰，日志写明是超时（07:33 那次的 60002 不许再来）', async () => {
    let starts = 0
    const scheduled: number[] = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    startBypassEmbedHostAfterFirstFrame({
      start: () => { starts += 1 },
      getMainWindow: () => ({}),
      log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
      waitForFirstFrame: async () => 'timeout',
      schedule: (delayMs, run) => { scheduled.push(delayMs); setTimeout(run, 0) }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(starts).toBe(1)
    // 超时不再叠错峰：否则上界变成 4+2=6 秒，又回到「等满上界」。
    expect(scheduled).toEqual([])
    const deferred = logs.find((entry) => entry.event === 'start-deferred')
    expect(deferred?.fields).toMatchObject({ outcome: 'timeout', reason: 'first-frame-timeout' })
  })

  /**
   * 2026-12-14 07:33 那次真机：首帧相对 `window-created` 要 76.06 秒才到，而上界写的是 60 秒，
   * 于是 `start-deferred {outcome:"timeout", waitedMs:60002}`——干等 60 秒，然后 DSH 那 12.9 秒
   * 正好落在窗口最后 14 秒里。上界必须短到「慢启动时不会干等」。
   *
   * 红证：把 `STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS` 改回 60_000，本条立刻红。
   */
  it('上界是秒级而不是分钟级：慢启动（首帧 76 秒）里不许等满 60 秒', async () => {
    expect(STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS).toBeLessThanOrEqual(5_000)
    expect(STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS).toBeGreaterThan(0)
    // 76 秒那种启动在门这边就表现为「等不到」：那就立刻起，不再往后推。
    let starts = 0
    startBypassEmbedHostAfterFirstFrame({
      start: () => { starts += 1 },
      getMainWindow: () => ({}),
      log: () => undefined,
      waitForFirstFrame: async () => 'timeout',
      schedule: () => { throw new Error('超时路径不该再排任何延迟') }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(starts).toBe(1)
  })

  it('退出期窗口已经没了就不在退出链路上新起子进程', async () => {
    let starts = 0
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    startBypassEmbedHostAfterFirstFrame({
      start: () => { starts += 1 },
      getMainWindow: () => null,
      log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) },
      waitForFirstFrame: async () => 'reached',
      schedule: (_delayMs, run) => { setTimeout(run, 0) }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(starts).toBe(0)
    expect(logs.map((entry) => entry.event)).toContain('start-deferred-skipped')
  })
})

describe('起宿主前先写名册（2026-12-14 真机：子进程先起、读到旧名册，新名被判「不在宿主里」）', () => {
  it('顺序是「先对齐名册、再写盘、最后拉子进程」，日志里能查到这一次的顺序', async () => {
    const order: string[] = []
    const logs: Array<{ event: string; fields?: Record<string, unknown> }> = []
    startHostAfterPresetSync({
      syncNames: async () => { await new Promise((resolve) => { setTimeout(resolve, 1) }); order.push('names') },
      syncPresets: () => { order.push('sync') },
      start: () => { order.push('start') },
      log: (event, fields) => { logs.push({ event, ...(fields === undefined ? {} : { fields }) }) }
    })
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    expect(order).toEqual(['names', 'sync', 'start'])
    expect(logs.map((entry) => entry.fields?.order)).toContain('preset-then-start')
  })

  it('名册同步抛错 → 不起子进程（宁可不跑，也不带着旧名册起）', async () => {
    let started = 0
    const logs: string[] = []
    startHostAfterPresetSync({
      syncNames: async () => { throw new Error('db-locked') },
      syncPresets: () => undefined,
      start: () => { started += 1 },
      log: (event) => { logs.push(event) }
    })
    await new Promise((resolve) => { setTimeout(resolve, 10) })
    expect(started).toBe(0)
    expect(logs).toContain('start-host-after-preset-sync-failed')
  })
})
