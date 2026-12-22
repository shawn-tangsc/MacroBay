import type { WorkLogActivityStep } from '@platform/agent-hall/read/workLogActivity'
import { currentWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'

/**
 * 编排器的活动打点（hall §7.3）：一次运行在活动条上走 `queued → preparing → analyzing → persisting → notifying`。
 *
 * 三条纪律：
 * 1. **先写库、再 finish**：`endRunActivity` 只在日志那一行写完之后调（调用点就在编排器里，顺序写死）。
 * 2. 打点**不是闸门**：没注册活动内存、认不出角色、库读不到，都只是少一条活动，绝不影响这次运行。
 * 3. 只有编排器打这一组点；日报与播报在自己的写入口打各自那一档。
 */
export type RunActivityActorResolver = (
  triggerKey: string,
  moduleId?: string | null
) => string | undefined

export type RunActivity = Readonly<{
  begin: (run: Readonly<{ id: string; triggerKey: string; moduleId?: string | null }>) => void
  beat: (runId: string, step: WorkLogActivityStep) => void
  end: (runId: string) => void
}>

export function createRunActivity(resolveActorKey: RunActivityActorResolver): RunActivity {
  const inFlight = new Map<string, Readonly<{ actorKey: string; workKey: string }>>()

  const begin: RunActivity['begin'] = (run) => {
    const activity = currentWorkLogActivity()
    if (activity === undefined) return
    const actorKey = resolveActorKey(run.triggerKey, run.moduleId)
    if (actorKey === undefined) return
    const workKey = `run:${run.id}`
    inFlight.set(run.id, { actorKey, workKey })
    activity.enter({ actorKey, workKey, step: 'queued' })
  }

  const beat: RunActivity['beat'] = (runId, step) => {
    const entry = inFlight.get(runId)
    if (entry === undefined) return
    currentWorkLogActivity()?.beat(entry.workKey, step)
  }

  const end: RunActivity['end'] = (runId) => {
    const entry = inFlight.get(runId)
    if (entry === undefined) return
    inFlight.delete(runId)
    currentWorkLogActivity()?.finish(entry.workKey)
  }

  return { begin, beat, end }
}
