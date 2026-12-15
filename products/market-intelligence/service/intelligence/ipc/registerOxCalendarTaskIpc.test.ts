import { describe, expect, it, vi } from 'vitest'

import { OX_CALENDAR_TASK_IPC_METHODS } from '../../../contracts/oxCalendarTaskIpc'
import { registerOxCalendarTaskIpc } from './registerOxCalendarTaskIpc'

/**
 * 丑牛四个任务的手动入口（用户 2026-12-15 06:1x：殿上「立即分析」下拉的测试按钮）。
 *
 * 这一层只有三条自家判据：**认键**（只跑读者点的那一条，不猜）、**单飞**（连点不派第二趟）、
 * **回执**（派了几条 / 失败码原样透出）。真正跑活的四个函数由装配处给，这里用假的。
 */
type Handler = (payload: unknown) => Promise<unknown>

function harness(runners?: Partial<Record<'broadcast' | 'preReleaseBackfill' | 'postReleaseValues' | 'interpretation', () => Promise<number>>>) {
  const handlers = new Map<string, Handler>()
  const register = ((productId: string, method: string, handler: Handler) => {
    handlers.set(`${productId}:${method}`, handler)
  }) as never
  const calls: string[] = []
  const runner = (name: 'broadcast' | 'preReleaseBackfill' | 'postReleaseValues' | 'interpretation') => {
    const custom = runners?.[name]
    if (custom !== undefined) return custom
    return async () => { calls.push(name); return 1 }
  }
  const log = vi.fn()
  registerOxCalendarTaskIpc(register, {
    broadcast: runner('broadcast'),
    preReleaseBackfill: runner('preReleaseBackfill'),
    postReleaseValues: runner('postReleaseValues'),
    interpretation: runner('interpretation')
  }, log)
  const run = (payload: unknown): Promise<unknown> =>
    handlers.get(`market-intelligence:${OX_CALENDAR_TASK_IPC_METHODS.runNow}`)!(payload)
  return { run, calls, log }
}

describe('丑牛四个任务的手动入口', () => {
  it('点哪一条就跑哪一条：四次点击各打自己那条任务', async () => {
    const h = harness()
    for (const task of ['broadcast', 'preReleaseBackfill', 'postReleaseValues', 'interpretation'] as const) {
      await expect(h.run({ task })).resolves.toMatchObject({ state: 'completed', task, dispatched: 1 })
    }
    expect(h.calls).toEqual(['broadcast', 'preReleaseBackfill', 'postReleaseValues', 'interpretation'])
  })

  it('派出去几条如实回执（0 是「没有可派」，不是失败）', async () => {
    const h = harness({ preReleaseBackfill: async () => 0 })
    await expect(h.run({ task: 'preReleaseBackfill' }))
      .resolves.toEqual({ state: 'completed', task: 'preReleaseBackfill', dispatched: 0 })
  })

  it('任务键不认识 → 具名失败，且一条都不跑（不猜成某一档）', async () => {
    const h = harness()
    await expect(h.run({ task: 'daily-briefing' }))
      .resolves.toMatchObject({ state: 'failed', failureCode: 'invalid-ox-calendar-task' })
    await expect(h.run({})).resolves.toMatchObject({ state: 'failed', failureCode: 'invalid-ox-calendar-task' })
    expect(h.calls).toEqual([])
  })

  it('连点同一条：上一拍没回来就不派第二趟（回 already-running）', async () => {
    // 先把这一拍「挂住」，再点第二次：判据是第二次立刻回 skipped，且这一拍只跑过一次。
    let release: (value: number) => void = () => undefined
    const pending = new Promise<number>((resolve) => { release = resolve })
    let runs = 0
    const h = harness({ broadcast: async () => { runs += 1; return await pending } })
    const first = h.run({ task: 'broadcast' })
    await Promise.resolve()
    await expect(h.run({ task: 'broadcast' }))
      .resolves.toEqual({ state: 'skipped', task: 'broadcast', reasonCode: 'already-running' })
    release(2)
    await expect(first).resolves.toEqual({ state: 'completed', task: 'broadcast', dispatched: 2 })
    expect(runs).toBe(1)
    // 落地之后再点一次：可以跑（单飞只在飞的时候生效）。
    await expect(h.run({ task: 'broadcast' })).resolves.toMatchObject({ state: 'completed' })
  })

  it('任务抛错 → 失败码原样透出，并与结果一起记一行日志', async () => {
    const h = harness({ interpretation: async () => { throw new Error('dsh-runtime-unavailable') } })
    await expect(h.run({ task: 'interpretation' }))
      .resolves.toEqual({ state: 'failed', task: 'interpretation', failureCode: 'dsh-runtime-unavailable' })
    expect(h.log).toHaveBeenCalledWith('warn', 'MI_OX_CALENDAR_TASK_NOW', {
      task: 'interpretation', state: 'failed', failureCode: 'dsh-runtime-unavailable'
    })
  })
})
