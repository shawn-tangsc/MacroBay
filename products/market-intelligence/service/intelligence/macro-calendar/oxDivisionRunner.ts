import { oxDivisionLifecyclePolicy, type OxDivisionMember } from '@capabilities/event-watch/browser'
import type { OxDivisionAttemptOutcome, OxDivisionMemberStore } from './oxDivisionMemberStore'

/**
 * **小弟干活的执行层**（Chief 2026-12-10 判据③）：领一条（受并发上限约束）→ 跑 → 按结局记账。
 *
 * 三件事只在这里做：
 * 1. **60 秒超时**：到点 `abort` 并当「超时」处理，不是无限等——超时和失败一样按小时重排；
 * 2. **结局回写**：成功/失败/超时都走 `store.settle`，次数与「已放弃」只在那一处算；
 * 3. **不重试、不排队自己**：这一拍派几条由 `claimDue` 按并发上限决定，下一次谁来叫醒由作业决定
 *    （作业规矩：handler 不许自己 reschedule）。
 *
 * 真活由调用方注入（`runTask`）：取证、分析、回补各是各的活，执行层只管「跑一趟、按时收手」。
 */
export type OxDivisionRunnerDeps = Readonly<{
  store: OxDivisionMemberStore
  /** 真活：拿到小弟与中止信号跑一趟；抛错＝失败，抛 `AbortError` 也可能，统一按失败记。 */
  runTask: (member: OxDivisionMember, signal: AbortSignal) => Promise<unknown>
  now?: () => number
  timeoutMs?: number
}>

export type OxDivisionRunOutcome = Readonly<{ memberId: string; outcome: OxDivisionAttemptOutcome }>

export async function runDueOxDivisionTasks(
  deps: OxDivisionRunnerDeps
): Promise<readonly OxDivisionRunOutcome[]> {
  const now = deps.now ?? (() => Date.now())
  const claimed = await deps.store.claimDue(now())
  if (claimed.length === 0) return Object.freeze([])
  const outcomes = await Promise.all(claimed.map(async (member) => {
    const outcome = await attempt(deps, member)
    // 结算的是这一趟真正跑的那条任务（按角色固定之后，一只成员可能同时领多条）。
    const taskKey = (member.activeTasks ?? [])[0] ?? member.taskKey
    await deps.store.settle({ memberId: member.memberId, outcome,
      ...(taskKey === undefined ? {} : { taskKey }) }, now())
    return Object.freeze({ memberId: member.memberId, outcome })
  }))
  return Object.freeze(outcomes)
}

/** 跑一趟，最多 `taskTimeoutMs`：超时就 abort，按「超时」而不是「失败」记（下一步不同）。 */
async function attempt(deps: OxDivisionRunnerDeps, member: OxDivisionMember): Promise<OxDivisionAttemptOutcome> {
  const timeoutMs = deps.timeoutMs ?? oxDivisionLifecyclePolicy.taskTimeoutMs
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => { controller.abort(); resolve('timeout') }, timeoutMs)
    timer.unref?.()
  })
  try {
    const ran = deps.runTask(member, controller.signal).then(() => 'done' as const).catch(() => 'failed' as const)
    return await Promise.race([ran, timedOut])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}
