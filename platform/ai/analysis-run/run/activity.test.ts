import { describe, expect, it } from 'vitest'

import { createWorkLogActivity, registerWorkLogActivity, type WorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { createRunActivity } from './activity'

/**
 * 打点接线（hall §7.3）：一次运行在活动条上依次走四个档位，日志写完之后消失。
 *
 * 用真的活动内存，只把「时刻/调度」注入成可控的；角色解析由调用方注入，平台不认识任何角色名。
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

const resolveActor = (triggerKey: string): string | undefined =>
  triggerKey === 'unregistered.key' ? undefined : 'zodiac-rat'

describe('编排器打点：四个档位，写完日志才消失', () => {
  it('一次分析依次 queued → preparing → analyzing → persisting → notifying，然后移除', () => {
    const { steps, open } = registeredActivity()
    const runActivity = createRunActivity(resolveActor)
    runActivity.begin({ id: 'run-1', triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' })
    expect(open()).toEqual(['run:run-1'])

    runActivity.beat('run-1', 'preparing')
    runActivity.beat('run-1', 'analyzing')
    runActivity.beat('run-1', 'persisting')
    runActivity.beat('run-1', 'notifying')
    expect(open()).toEqual(['run:run-1'])

    runActivity.end('run-1')
    expect(open()).toEqual([])
    expect(steps).toEqual(['enter:queued', 'beat:preparing', 'beat:analyzing', 'beat:persisting', 'beat:notifying', 'finish:run:run-1'])
  })

  it('中途失败：收尾时移除，不残留（fail/cancel 的包裹就调这一下）', () => {
    const { open } = registeredActivity()
    const runActivity = createRunActivity(resolveActor)
    runActivity.begin({ id: 'run-2', triggerKey: 'signal.fear-greed.extreme', moduleId: 'fear-greed' })
    expect(open()).toEqual(['run:run-2'])
    runActivity.end('run-2')
    expect(open()).toEqual([])
  })

  it('认不出角色的运行不进活动条（不拿别的角色顶）', () => {
    const { steps, open } = registeredActivity()
    const runActivity = createRunActivity(resolveActor)
    runActivity.begin({ id: 'run-3', triggerKey: 'unregistered.key' })
    expect(steps).toEqual([])
    expect(open()).toEqual([])
  })
})
