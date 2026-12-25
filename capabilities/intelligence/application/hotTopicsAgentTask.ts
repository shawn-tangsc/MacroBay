import type { AnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'

import type { MonkeyMainDutyTaskKind } from '../contracts/monkeySquadStatus'
import type { SquareHotTopicsAskPort } from '../square-hot-topics/squareHotTopicsProcessing'
import { runAgentTaskInBotLane } from './hotTopicsBotLane'
import { registerMonkeyJuniorTask } from './monkeyJuniorTaskRegistry'

/**
 * 热点（青尾）/ 博主帖（墨尾）的「一任务一段」边界（2026-12-25 收口）。
 *
 * - 一次任务 = 一次 `run(label, work)`：整段持该 bot 的平台车道（同 bot 串行），任务内所有提问
 *   用 `${runId}:q1`、`${runId}:q2`… 作为 taskId；平台 `runKeyOf` 按 runId 记账，
 *   第一问前换一段干净 part，其余各问共用这一段（同一 sessionId）。
 * - 不同任务各有自己的 runId：上一单结束、下一单开始前再换一段干净 part。
 * - 不同 bot 各一把车道锁、互不等待。
 */
export type HotTopicsAgentTaskRunner = Readonly<{
  ask: SquareHotTopicsAskPort
  run: <T>(label: string, work: () => Promise<T>) => Promise<T>
}>

type ActiveScope = { runId: string; calls: number }

export function createHotTopicsAgentTaskRunner(input: Readonly<{
  agentId: string
  /** runId 前缀（`square-hot-topics` / `monkey-blogger-lead`），用于日志与幂等键辨识。 */
  runPrefix: string
  invocation: Pick<AnalysisInvocation, 'invokeText'>
  timeoutMs?: number
  laneLog?: (event: string, fields: Readonly<Record<string, unknown>>) => void
  /** 主职责任务登记（青尾/墨尾班组真实状态与 mainDutyIdle 用）；缺省不登记（用例/非主职责）。 */
  squadTaskKind?: MonkeyMainDutyTaskKind
}>): HotTopicsAgentTaskRunner {
  let active: ActiveScope | undefined
  const timeoutMs = input.timeoutMs ?? 90_000
  const run = async <T>(label: string, work: () => Promise<T>): Promise<T> => {
    const runId = `${input.runPrefix}:${label}:${Date.now()}-${Math.floor(Math.random() * 1e6)}`
    return runAgentTaskInBotLane({
      agentId: input.agentId,
      workKey: runId,
      ...(input.laneLog === undefined ? {} : { log: input.laneLog })
    }, async () => {
      const previous = active
      const scope: ActiveScope = { runId, calls: 0 }
      active = scope
      const releaseSquadTask = input.squadTaskKind === undefined
        ? undefined
        : registerMonkeyJuniorTask({ agentId: input.agentId, kind: input.squadTaskKind, label })
      try {
        return await work()
      } finally {
        releaseSquadTask?.()
        active = previous
      }
    })
  }
  const ask: SquareHotTopicsAskPort = async (messages) => {
    const scope = active
    // 没有显式任务边界（理论上所有生产调用方都包了 run）：自己成一段任务，至少不跨调用共享上下文。
    if (scope === undefined) return run('direct', () => ask(messages))
    scope.calls += 1
    const taskId = `${scope.runId}:q${scope.calls}`
    const result = await input.invocation.invokeText({
      taskId,
      messages: messages.map((message) => ({ role: message.role, content: message.content })),
      timeoutMs
    })
    return result.ok ? { ok: true, text: result.text } : { ok: false, code: result.errorCode }
  }
  return { ask, run }
}
