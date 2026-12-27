/**
 * §9.50 终审「不过」待改稿/复审的查询（平台结构，不判内容）。
 *
 * 业务 ledger 提供纯查询 `redoPending(run)`；运行时按 workKey 注册查询器（基于当前 run 快照 + 尚未落位的
 * 显式交付实时算）；`report_finished` 与本运行时共用 `groupTaskRedoPendingOf(workKey)`，不依赖轮询先后。
 */
import type { GroupTaskRedoPending, GroupTaskRun, GroupTaskStep, GroupTaskStepSpec, GroupTaskWorkflow } from './dshGroupTaskRuntime.ts'
import { applyGroupTaskDeliveries } from './dshGroupTaskSubmissions.ts'

const redoQueries = new Map<string, () => GroupTaskRedoPending | undefined>()

export function registerGroupTaskRedoPending(workKey: string, query: () => GroupTaskRedoPending | undefined): void {
  redoQueries.set(workKey, query)
}

export function unregisterGroupTaskRedoPending(workKey: string): void {
  redoQueries.delete(workKey)
}

/** 单一查询口：没有查询器/查询抛错都按「不 pending」处理（不猜、不收单）。 */
export function groupTaskRedoPendingOf(workKey: string): GroupTaskRedoPending | undefined {
  const query = redoQueries.get(workKey)
  if (query === undefined) return undefined
  try {
    return query()
  } catch {
    return undefined
  }
}

/**
 * 用当前状态 + 尚未落位的显式交付算出 run 快照（只读：克隆 slots，不改运行时槽/不推进 cursor/不清计数）。
 * 同轮「终审不过 → report_finished」时，终审交付可能还在提交台账、尚未被轮询落位，这里让它可见。
 */
export function pendingGroupTaskRunOf(input: Readonly<{
  workKey: string
  workflow: GroupTaskWorkflow
  roomId: string
  roomName: string
  specs: readonly GroupTaskStepSpec[]
  slots: readonly (GroupTaskStep | undefined)[]
  cursor: number
  lastSeenAt: number
  elapsedSeconds: number
  nudges: number
  redos: number
  redoSteps: readonly number[]
}>): GroupTaskRun {
  const slots = [...input.slots]
  const patch = applyGroupTaskDeliveries({
    workKey: input.workKey,
    specs: input.specs,
    slots,
    cursor: input.cursor,
    lastSeenAt: input.lastSeenAt,
    ...(input.workflow.canReplaceStepOf === undefined ? {} : { canReplaceStepOf: input.workflow.canReplaceStepOf }),
    readOnly: true
  })
  return Object.freeze({
    workKey: input.workKey,
    workflow: input.workflow,
    roomId: input.roomId,
    roomName: input.roomName,
    steps: Object.freeze(slots.filter((step): step is GroupTaskStep => step !== undefined)),
    ok: false,
    detail: '进行中',
    seconds: input.elapsedSeconds,
    nudges: input.nudges,
    redos: input.redos,
    redoSteps: Object.freeze([...input.redoSteps]),
    ...(patch.cursor < input.specs.length ? { cursor: patch.cursor } : {}),
    stuckAt: null
  })
}
