import { describe, expect, it } from 'vitest'

import { createWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'

/**
 * 活动内存（hall §7.3）：日志是事实，内存是现在。守四条：
 * 1. 入内存 → 写出日志那一刻移除（顺序由调用方保证「先写库、再 finish」）；
 * 2. 库赢：内存活着但运行行已终态 → 读口移除并留 `work-log-activity-drift`；
 * 3. 重启只从 `queued` 重建（`running` 的由启动对账判死，不进活动条）；
 * 4. 卡住不从活动条消失；事件 250ms 合并且只带 `revision`。
 */
function clock(start: string) {
  let current = start
  return { now: () => current, advance: (iso: string) => { current = iso } }
}

describe('workLogActivity：现在谁在干活', () => {
  it('进入流程就在，写出日志那一刻移除', () => {
    const time = clock('2026-12-09T05:00:00.000Z')
    const activity = createWorkLogActivity({ now: time.now })
    activity.enter({ actorKey: 'zodiac-tiger', workKey: 'run:1', step: 'analyzing' })
    expect(activity.snapshot().items.map((item) => [item.workKey, item.step])).toEqual([['run:1', 'analyzing']])

    activity.finish('run:1')
    expect(activity.snapshot().items).toEqual([])
  })

  it('同一只可以同时有多条（按 work_key 列，不按角色列）', () => {
    const activity = createWorkLogActivity({ now: () => '2026-12-09T05:00:00.000Z' })
    activity.enter({ actorKey: 'zodiac-dragon', workKey: 'trigger:a', step: 'preparing' })
    activity.enter({ actorKey: 'zodiac-dragon', workKey: 'trigger:b', step: 'analyzing' })
    expect(activity.snapshot().items.map((item) => item.workKey)).toEqual(['trigger:a', 'trigger:b'])
  })

  it('库赢：运行行已终态的条目被移除，并留一条 work-log-activity-drift', () => {
    const drifts: Array<{ event: string; fields: Record<string, unknown> }> = []
    const activity = createWorkLogActivity({
      now: () => '2026-12-09T05:00:00.000Z',
      runStateOf: (workKey) => (workKey === 'run:dead' ? 'terminal' : 'active'),
      driftLog: (event, fields) => { drifts.push({ event, fields }) }
    })
    activity.enter({ actorKey: 'zodiac-rat', workKey: 'run:dead', step: 'persisting' })
    activity.enter({ actorKey: 'zodiac-rat', workKey: 'run:alive', step: 'analyzing' })

    expect(activity.snapshot().items.map((item) => item.workKey)).toEqual(['run:alive'])
    expect(drifts).toEqual([{ event: 'work-log-activity-drift', fields: { workKey: 'run:dead', actorKey: 'zodiac-rat', step: 'persisting' } }])
  })

  it('重启只从 queued 重建：喂什么重建什么', () => {
    const activity = createWorkLogActivity({ now: () => '2026-12-09T05:00:00.000Z' })
    activity.enter({ actorKey: 'zodiac-rat', workKey: 'run:stale', step: 'analyzing' })
    activity.rebuild([{ actorKey: 'zodiac-goat', workKey: 'trigger:q1', step: 'queued', startedAt: '2026-12-09T04:00:00.000Z' }])

    const items = activity.snapshot().items
    expect(items.map((item) => item.workKey)).toEqual(['trigger:q1'])
    expect(items[0]!.step).toBe('queued')
  })

  it('卡住不从活动条消失：超过阈值标 stalled', () => {
    const time = clock('2026-12-09T05:00:00.000Z')
    const activity = createWorkLogActivity({ now: time.now, stalledAfterMs: 60_000 })
    activity.enter({ actorKey: 'zodiac-dog', workKey: 'run:slow', step: 'analyzing', at: '2026-12-09T05:00:00.000Z' })

    time.advance('2026-12-09T05:00:30.000Z')
    expect(activity.snapshot().items[0]!.stalled).toBe(false)

    time.advance('2026-12-09T05:05:00.000Z')
    const items = activity.snapshot().items
    expect(items).toHaveLength(1)
    expect(items[0]!.stalled).toBe(true)
  })

  it('事件 250ms 合并一次，载荷只有 revision', () => {
    const scheduled: Array<() => void> = []
    const emitted: Array<Record<string, unknown>> = []
    const activity = createWorkLogActivity({
      now: () => '2026-12-09T05:00:00.000Z',
      emit: (payload) => { emitted.push({ ...payload }) },
      schedule: (run) => { scheduled.push(run) }
    })

    activity.enter({ actorKey: 'zodiac-monkey', workKey: 'run:a', step: 'queued' })
    activity.beat('run:a', 'analyzing')
    activity.beat('run:a', 'persisting')
    // 三次变化，只排了一次；跑完只发一次，且只带 revision。
    expect(scheduled).toHaveLength(1)
    scheduled[0]!()
    expect(emitted).toEqual([{ revision: 3 }])
    expect(Object.keys(emitted[0]!)).toEqual(['revision'])
  })
})
