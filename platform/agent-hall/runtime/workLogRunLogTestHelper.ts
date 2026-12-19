/**
 * 用例侧助手（不是生产入口）：按新的公共 API 写一行「运行」记录，替代已删除的旧写点
 * `runRunning` / `runFinished` / `runSucceeded`。内容由调用方的 `runLogRowFor` 给，写法走
 * `@platform/agent-hall` 的 `appendNextVersion`（与生产同一条路）。
 */
import { appendNextVersion } from './records'
import { RECONCILED_RUN_DETAIL_CODES } from '../contracts/workLog'

type RunLogRowLike = Readonly<{
  actorKey: string
  workKey: string
  titleKey: string
  titleParams?: Readonly<Record<string, string | number | boolean | null>>
  payload?: Readonly<Record<string, unknown>>
  moduleId: string | null
  detailRef: Readonly<Record<string, unknown>>
  startedAt: string | null
  queuedAt: string
  alreadyHasStatus: boolean
}>

export function recordRunLog(
  points: Readonly<{ runLogRowFor: (runId: string, status: 'running' | 'succeeded' | 'failed' | 'abandoned') => RunLogRowLike | undefined }>,
  runId: string,
  status: 'running' | 'succeeded' | 'failed' | 'abandoned',
  completedAt?: string,
  failureCode?: string,
  failureDetailCode?: string
): boolean {
  const row = points.runLogRowFor(runId, status)
  if (row === undefined || row.alreadyHasStatus) return false
  const reconciled = failureDetailCode !== undefined && RECONCILED_RUN_DETAIL_CODES.includes(failureDetailCode)
  const endedAt = completedAt ?? row.startedAt ?? row.queuedAt
  const occurredAt = reconciled ? row.startedAt ?? row.queuedAt : endedAt
  const extra =
    status === 'failed' || status === 'abandoned'
      ? {
          ...(failureCode === undefined ? {} : { failureCode }),
          ...(failureDetailCode === undefined || failureDetailCode === null ? {} : { failureDetailCode }),
          ...(reconciled ? { reconciled: true } : {})
        }
      : {}
  const event = status === 'running' ? 'start' : status === 'succeeded' ? 'finish' : status === 'failed' ? 'fail' : 'stop'
  appendNextVersion(
    {
      workKey: row.workKey,
      actorId: row.actorKey,
      event,
      occurredAt: status === 'running' ? completedAt ?? row.startedAt ?? row.queuedAt : occurredAt,
      titleKey: row.titleKey,
      ...(row.titleParams === undefined ? {} : { titleParams: row.titleParams }),
      detailRef: { ...row.detailRef, ...extra },
      payload: row.payload ?? {},
      moduleId: row.moduleId
    },
    { throwOnFailure: true }
  )
  return true
}
