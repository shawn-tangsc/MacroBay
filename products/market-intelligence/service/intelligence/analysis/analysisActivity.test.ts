import { describe, expect, it } from 'vitest'

import { createWorkLogActivity, registerWorkLogActivity, type WorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { createWorkLogStore } from '../store/workLogStore'
import { createWorkLogWritePoints } from '../store/workLogWritePoints'
import { beginRunActivity, beatRun, endRunActivity } from './analysisActivity'

/**
 * 打点接线（hall §7.3）：一次运行在活动条上依次走四个档位，日志写完之后消失。
 *
 * 用真的活动内存 + 真的写点，只把「时刻/调度」注入成可控的——事件合并那段另有用例。
 */
function registeredActivity(): Readonly<{ activity: WorkLogActivity; steps: string[]; open: () => readonly string[] }> {
  const steps: string[] = []
  const activity = createWorkLogActivity({
    now: () => '2026-12-09T05:00:00.000Z',
    emit: () => undefined,
    schedule: () => undefined
  })
  // 记录「进/走」，不改活动内存本身的行为。
  const wrapped: WorkLogActivity = {
    enter: (input) => { steps.push(`enter:${input.step}`); activity.enter(input) },
    beat: (workKey, step, at) => { steps.push(`beat:${step}`); activity.beat(workKey, step, at) },
    finish: (workKey) => { steps.push(`finish:${workKey}`); activity.finish(workKey) },
    snapshot: () => activity.snapshot(),
    rebuild: (entries) => activity.rebuild(entries)
  }
  registerWorkLogActivity(wrapped)
  return { activity: wrapped, steps, open: () => activity.snapshot().items.map((item) => item.workKey) }
}

describe('编排器打点：四个档位，写完日志才消失', () => {
  it('一次分析依次 queued → preparing → analyzing → persisting → notifying，然后移除', () => {
    const { steps, open } = registeredActivity()
    beginRunActivity({ id: 'run-1', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })
    expect(open()).toEqual(['run:run-1'])

    beatRun('run-1', 'preparing')
    beatRun('run-1', 'analyzing')
    beatRun('run-1', 'persisting')
    beatRun('run-1', 'notifying')
    expect(open()).toEqual(['run:run-1'])

    endRunActivity('run-1')
    expect(open()).toEqual([])
    expect(steps).toEqual(['enter:queued', 'beat:preparing', 'beat:analyzing', 'beat:persisting', 'beat:notifying', 'finish:run:run-1'])
  })

  it('中途失败：收尾时移除，不残留（fail/cancel 的包裹就调这一下）', () => {
    const { open } = registeredActivity()
    beginRunActivity({ id: 'run-2', triggerKey: 'signal.fear-greed.extreme', moduleId: 'fear-greed' })
    expect(open()).toEqual(['run:run-2'])
    endRunActivity('run-2')
    expect(open()).toEqual([])
  })

  it('认不出生肖的运行不进活动条（不拿别的角色顶）', () => {
    const { steps, open } = registeredActivity()
    beginRunActivity({ id: 'run-3', triggerKey: 'unregistered.key' })
    expect(steps).toEqual([])
    expect(open()).toEqual([])
  })
})

describe('日报/播报的活动窗口：进入 → 写日志那一行 → 移除', () => {
  function points() {
    const database = new (require('node:sqlite') as typeof import('node:sqlite')).DatabaseSync(':memory:')
    return { database, points: createWorkLogWritePoints({ database, workLog: createWorkLogStore(database) }) }
  }

  it('日报：persisting 进入，写完那一行就消失', () => {
    const { steps, open } = registeredActivity()
    const { database, points: writePoints } = points()
    expect(writePoints.briefingSaved({ key: '2026-12-09:day', occurredAt: '2026-12-09T05:00:00.000Z' })).toBe(true)
    expect(steps).toEqual(['enter:persisting', 'finish:briefing:2026-12-09:day'])
    expect(open()).toEqual([])
    expect((database.prepare('select count(*) as count from agent_hall_work_log').get() as Record<string, unknown>).count).toBe(1)
  })

  it('播报：notifying 进入，写完那一行就消失', () => {
    const { steps } = registeredActivity()
    const { points: writePoints } = points()
    writePoints.broadcastSaved({ batchId: 'batch-1', occurredAt: '2026-12-09T05:00:00.000Z' })
    expect(steps).toEqual(['enter:notifying', 'finish:broadcast:batch-1'])
  })
})
