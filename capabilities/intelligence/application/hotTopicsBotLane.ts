import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'
import { runInBotLane } from '@platform/ai/agent/frameworks/dsh/dshBotLane'

type BotLaneResolve = (roleKey: string) => Promise<Readonly<{ botId: string }> | undefined>

/** 按角色键解析该 bot 的车道 key；取不到运行时退回 agentId（不另造一把锁）。 */
export async function resolveBotLaneId(
  agentId: string,
  resolve: BotLaneResolve = resolveAnalysisAuthorRuntime
): Promise<string> {
  const runtime = await resolve(agentId).catch(() => undefined)
  return runtime?.botId ?? agentId
}

/**
 * 热点（青尾）/ 博主帖（墨尾）的模型调用整段包进平台进程级 `runInBotLane`：
 * 与 ask_bot / 频道应答 / 叫醒共用同一把锁（按该 botId），同 bot 并发时排队等上一单整段结束，
 * 不并发换段、不落旧 part。
 */
export async function runAgentTaskInBotLane<T>(
  input: Readonly<{
    agentId: string
    workKey: string
    resolve?: BotLaneResolve
    log?: (event: string, fields: Readonly<Record<string, unknown>>) => void
  }>,
  task: () => Promise<T>
): Promise<T> {
  const botId = await resolveBotLaneId(input.agentId, input.resolve)
  return runInBotLane({
    botId,
    workKey: input.workKey,
    ...(input.log === undefined ? {} : { log: (event, fields) => input.log?.(event, fields) })
  }, task)
}
