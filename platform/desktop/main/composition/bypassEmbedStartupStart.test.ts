/**
 * 「启动即拉起宿主」那道门的判据：**首帧之前一次都不 start，首帧之后恰好一次**。
 *
 * 反向判据（红证）：把 `startBypassEmbedHostAfterFirstFrame` 换成直接 `start()`，
 * 第一条用例立刻红——那就是 2026-12-13 量到的形状（子进程 15.47 秒全压在首帧前面）。
 */
import { describe, expect, it } from 'vitest'

import { STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS, startBypassEmbedHostAfterFirstFrame, startHostAfterPresetSync } from './bypassEmbedStartupStart'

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
    expect(scheduled).toEqual([2_000])
  })

  it('首帧打点丢了也照起（等待有上界）', async () => {
    let starts = 0
    const logs: string[] = []
    startBypassEmbedHostAfterFirstFrame({
      start: () => { starts += 1 },
      getMainWindow: () => ({}),
      log: (event) => { logs.push(event) },
      waitForFirstFrame: async () => 'timeout',
      schedule: (_delayMs, run) => { setTimeout(run, 0) }
    })
    await new Promise((resolve) => setTimeout(resolve, 5))
    expect(starts).toBe(1)
    expect(logs).toContain('start-deferred')
    expect(STARTUP_HOST_FIRST_FRAME_TIMEOUT_MS).toBeGreaterThan(23_420)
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
