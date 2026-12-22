/**
 * 崩溃收口（设计 §9.7.3）：上一个进程留下的「进行中」任务，启动时补一条终态。
 *
 * 三条纪律：
 *  1. **只收旧进程**：`recordedAt < bootAt` 的行才动；本次进程写入的（≥ bootAt）绝不碰——
 *     否则正在跑的任务会被刚启动的另一个实例判死；
 *  2. **查得到真实终态就按它补**（`outcomeOf(workKey)`：succeeded→finish，failed→fail，
 *     stopped/skipped/refused→stop）；**查不到才写 `stopped · startup-reconciled-unknown`**，
 *     任何时候不许编造成成功；
 *  3. **不删行、不改历史**：补记也是追加一行（版本由库定），历史一行不动。
 */
import {
  appendNextVersion,
  currentWorkRecordStorePort,
  type WorkRecordInputWithoutMechanics,
  type WorkRecordStorePort
} from '../runtime/records'
import type { WorkLogAction, WorkLogLifecycleStatus } from '../contracts/workLog'

export type ReconcileResult = Readonly<{ stopped: number; skipped: number }>

/** 真实终态 → 该补的那条动作：成功的补 finish，失败的补 fail，其余终态一律 stop。 */
function actionOfOutcome(status: WorkLogLifecycleStatus): WorkLogAction | undefined {
  if (status === 'succeeded') return 'finish'
  if (status === 'failed') return 'fail'
  if (status === 'stopped' || status === 'skipped' || status === 'refused') return 'stop'
  return undefined
}

function currentPort(): WorkRecordStorePort {
  const port = currentWorkRecordStorePort()
  if (port === undefined) throw new Error('agent-hall: work record runtime is not configured')
  return port
}

export function reconcileOpenAgentTasks(input: Readonly<{ bootAt: string }>): ReconcileResult {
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
    const outcome = port.outcomeOf?.(row.workKey)
    const action = outcome === undefined ? undefined : actionOfOutcome(outcome)
    const record: WorkRecordInputWithoutMechanics =
      action === undefined
        ? {
            workKey: row.workKey,
            actorId: row.actorId,
            event: 'stop',
            occurredAt: new Date().toISOString(),
            titleKey: row.titleKey,
            ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
            ...(row.detailRef === undefined ? {} : { detailRef: row.detailRef }),
            // 查不到真实终态：明说「不知道」——`startup-reconciled-unknown`，不写成成功。
            payload: { reason: 'startup-reconciled-unknown' }
          }
        : {
            workKey: row.workKey,
            actorId: row.actorId,
            event: action,
            occurredAt: new Date().toISOString(),
            titleKey: row.titleKey,
            ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
            ...(row.detailRef === undefined ? {} : { detailRef: row.detailRef }),
            // 查到的终态来自上一次运行自己的事实；这里只补记，不改历史。
            payload: { reconciled: true, outcome }
          }
    const result = appendNextVersion(record)
    if (result.state === 'written') stopped += 1
    else skipped += 1
  }
  return Object.freeze({ stopped, skipped })
}
