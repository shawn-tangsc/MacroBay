/**
 * 殿的两处实时接线（平台机制）：写者提交后叫醒读方 + 进程内活动内存。
 *
 * 平台不认识产品运行类型：卡住阈值与运行状态读口由调用方注入（`stalledAfterMs` / `getRun`）。
 * 写者叫醒的发射器登记在这里（进程内晚绑定），写通道与装配都从同一处取。
 */
import type { AgentHallAppendedPayload } from './events'
import { emitAgentHallActivity, emitAgentHallAppended } from './events'
import { createWorkLogActivity, registerWorkLogActivity } from '../read/workLogActivity'

/** 写者提交后叫醒读方的发射器（只在装配期登记一次；未登记时写者照常落库，只是没人被叫醒）。 */
let appendedEmitter: ((payload: AgentHallAppendedPayload) => void) | undefined

export function registerWorkLogAppendedEmitter(emit: (payload: AgentHallAppendedPayload) => void): void {
  appendedEmitter = emit
}

/** 晚期读发射器：建 store 时装配可能还没登记，所以每次叫醒现取。 */
export function currentWorkLogAppendedEmitter(): ((payload: AgentHallAppendedPayload) => void) | undefined {
  return appendedEmitter
}

/** 运行状态闭集：只判「终态 / 活着」两档，说不清就交给读口按库赢判。 */
const TERMINAL_RUN_STATUSES: ReadonlySet<string> = new Set([
  'succeeded', 'failed', 'cancelled', 'invalid-output', 'stale', 'superseded', 'skipped'
])

/**
 * 装配期接一次：把写者叫醒接到平台事件，把活动内存接到运行状态读口。
 *
 * 运行行的 status 由调用方读（产品/能力运行仓库）；读不到就是 `unknown`，不猜。
 */
export function registerAgentHallWorkLogWiring(input: Readonly<{
  stalledAfterMs: number
  getRun: (runId: string) => Readonly<{ status: string }> | undefined
}>): void {
  registerWorkLogAppendedEmitter((payload) => { emitAgentHallAppended(payload) })
  registerWorkLogActivity(createWorkLogActivity({
    stalledAfterMs: input.stalledAfterMs,
    runStateOf: (workKey) => {
      const run = workKey.startsWith('run:') ? input.getRun(workKey.slice(4)) : undefined
      if (run === undefined) return 'unknown'
      return TERMINAL_RUN_STATUSES.has(run.status) ? 'terminal' : 'active'
    },
    emit: (payload) => { emitAgentHallActivity(payload) }
  }))
}
