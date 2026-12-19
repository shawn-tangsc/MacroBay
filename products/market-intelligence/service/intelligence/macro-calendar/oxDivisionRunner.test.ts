import { afterEach, describe, expect, it, vi } from 'vitest'

import { oxDivisionLifecyclePolicy } from '@capabilities/event-watch/browser'
import { createOxDivisionMemberStore } from './oxDivisionMemberStore'
import { runDueOxDivisionTasks } from './oxDivisionRunner'

/**
 * 执行层（Chief 2026-12-10 判据③）：单次任务 60 秒超时——不返回就 abort、按「超时」记账、
 * 一小时后重排。红证：去掉超时那一档（只等 runTask）→ 这条用例挂住、下面的断言拿不到结局。
 */
const t0 = Date.parse('2026-12-10T00:00:00.000Z')

function storage() {
  let rows: Awaited<ReturnType<ReturnType<typeof createOxDivisionMemberStore>['list']>> = []
  return {
    readAll: async () => rows,
    writeAll: async (next: typeof rows) => { rows = next }
  }
}

afterEach(() => { vi.useRealTimers() })

describe('小弟执行层', () => {
  it('③ 60 秒不返回就中止：记「超时」、次数 +1、每小时再试', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(t0)
    const store = createOxDivisionMemberStore(storage())
    const member = await store.ensureTask({ taskKey: 'slow', name: '慢小弟', duty: '补时刻' }, Date.now())
    let aborted = false
    const running = runDueOxDivisionTasks({
      store,
      runTask: (_member, signal) => new Promise(() => {
        signal.addEventListener('abort', () => { aborted = true })
      })
    })
    await vi.advanceTimersByTimeAsync(oxDivisionLifecyclePolicy.taskTimeoutMs)
    await expect(running).resolves.toEqual([{ memberId: member.memberId, outcome: 'timeout' }])
    expect(aborted).toBe(true)
    const after = (await store.list())[0]!
    expect(after).toMatchObject({ status: 'idle', attempts: 1 })
    // 超时和失败一样：下一次最早在 1 小时后。
    expect(after.nextAttemptAt).toBe(new Date(t0 + oxDivisionLifecyclePolicy.taskTimeoutMs
      + oxDivisionLifecyclePolicy.retryIntervalMs).toISOString())
    expect(after.lastActionKey).toMatch(/oxDivisionLastTimeout$/u)
  })

  it('跑成功就记完成，不再重排；抛错记失败', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(t0)
    const store = createOxDivisionMemberStore(storage())
    const ok = await store.ensureTask({ taskKey: 'ok', name: '成的', duty: '补官网' }, Date.now())
    await expect(runDueOxDivisionTasks({ store, runTask: async () => 'done' }))
      .resolves.toEqual([{ memberId: ok.memberId, outcome: 'done' }])
    // 按角色固定之后：跑完这一条就回待命（不再是「这只成员做完了」的 done 终态）。
    const done = (await store.list()).find((member) => member.memberId === ok.memberId)!
    expect(done).toMatchObject({ status: 'idle', activeTasks: [] })
    expect(done.lastActionKey).toMatch(/oxDivisionLastDone$/u)

    const bad = await store.ensureTask({ taskKey: 'bad', name: '败的', duty: '补共识' }, Date.now())
    await expect(runDueOxDivisionTasks({ store, runTask: async () => { throw new Error('boom') } }))
      .resolves.toEqual([{ memberId: bad.memberId, outcome: 'failed' }])
    const failed = (await store.list()).find((member) => member.memberId === bad.memberId)!
    // 次数属于**任务**（队列里记），不属于成员：成员只报状态与最近动作。
    expect(failed).toMatchObject({ status: 'idle', activeTasks: [] })
    expect(failed.lastActionKey).toMatch(/oxDivisionLastFailed$/u)
  })
})
