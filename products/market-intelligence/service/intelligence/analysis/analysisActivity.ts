import type { WorkLogActivityStep } from '@platform/agent-hall/read/workLogActivity'
import { currentWorkLogActivity } from '@platform/agent-hall/read/workLogActivity'
import { workLogActorForTrigger } from '../store/workLogWritePoints'

/**
 * 编排器的打点（hall §7.3）：一次运行在活动条上走 `queued → preparing → analyzing → persisting → notifying`。
 *
 * 三条纪律：
 * 1. **先写库、再 finish**：`endRunActivity` 只在日志那一行写完之后调（调用点就在编排器里，顺序写死）。
 * 2. 打点**不是闸门**：没注册活动内存、认不出生肖、库读不到，都只是少一条活动，绝不影响这次运行。
 * 3. 只有编排器打这一组点；日报与播报在自己的写入口打各自那一档。
 */
const inFlight = new Map<string, Readonly<{ actorKey: string; workKey: string }>>()

/** 认领成功、尚未调模型时进入活动条（`queued`：已经被作业拿走，但还没开始准备）。 */
export function beginRunActivity(run: Readonly<{ id: string; triggerKey: string; moduleId?: string | null }>): void {
  const activity = currentWorkLogActivity()
  if (activity === undefined) return
  const actorKey = workLogActorForTrigger(run.triggerKey, run.moduleId)
  if (actorKey === undefined) return
  const workKey = `run:${run.id}`
  inFlight.set(run.id, { actorKey, workKey })
  activity.enter({ actorKey, workKey, step: 'queued' })
}

/** 到哪一步了。没进入过活动条（或已结束）就什么都不做。 */
export function beatRun(runId: string, step: WorkLogActivityStep): void {
  const entry = inFlight.get(runId)
  if (entry === undefined) return
  currentWorkLogActivity()?.beat(entry.workKey, step)
}

/** 日志那一行已经写进去（成功或失败）之后才调；**写之前调等于谎报干完了**。 */
export function endRunActivity(runId: string): void {
  const entry = inFlight.get(runId)
  if (entry === undefined) return
  inFlight.delete(runId)
  currentWorkLogActivity()?.finish(entry.workKey)
}
