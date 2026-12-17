/**
 * 崩溃收口（设计 §9.7.3）：上一个进程留下的「进行中」任务，启动时补一条 `stop`。
 *
 * 三条纪律：
 *  1. **只收旧进程**：`recordedAt < bootAt` 的行才动；本次进程写入的（≥ bootAt）绝不碰——
 *     否则正在跑的任务会被刚启动的另一个实例判死；
 *  2. **写 `stop` 不写 `fail`**：进程没了不等于任务失败，是「没跑完就停了」，界面上两种话要说清；
 *  3. **不删行、不改历史**：补记也是追加一行（版本由库定），历史一行不动。
 */
import {
  currentWorkRecordStorePort,
  appendNextVersion,
  type WorkRecordStorePort
} from '../runtime/records'

export type ReconcileResult = Readonly<{ stopped: number; skipped: number }>

export function reconcileOpenAgentTasks(input: Readonly<{ bootAt: string }>): ReconcileResult {
  // 端口由装配期配置；这里只读「旧的 running 行」。
  const port = currentPort()
  if (port.openRunningBefore === undefined) return Object.freeze({ stopped: 0, skipped: 0 })
  const open = port.openRunningBefore(input.bootAt)
  let stopped = 0
  let skipped = 0
  for (const row of open) {
    // 双保险：即使实现忘了过滤，这里也只收早于启动时刻的。
    if (row.recordedAt >= input.bootAt) {
      skipped += 1
      continue
    }
    const result = appendNextVersion({
      workKey: row.workKey,
      actorId: row.actorId,
      event: 'stop',
      occurredAt: new Date().toISOString(),
      titleKey: row.titleKey,
      payload: { reason: 'process-restarted' }
    })
    if (result.state === 'written') stopped += 1
    else skipped += 1
  }
  return Object.freeze({ stopped, skipped })
}

/** 端口只存在于运行时配置里（`configureWorkRecordRuntime` 那一份）。 */
function currentPort(): WorkRecordStorePort {
  const port = currentWorkRecordStorePort()
  if (port === undefined) throw new Error('agent-hall: work record runtime is not configured')
  return port
}
