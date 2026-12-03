import type {
  AgentSessionEventEpochsReadResult,
  AgentSessionEventsReadResult
} from '@platform/ai/agent-platform/schemas/sessionEventSchemas'

/**
 * 过程事件账本的**只读**入口。
 *
 * 只有这三条路，而且都走主进程的只读通道——渲染层不许直接读库，也没有任何写事件的路。
 * 返回值原样是「判别联合」：`ok:true` 才有数据，`ok:false` 带具名原因。
 * **不许在这里把 `ok:false` 折成空数组**，那正是「读不到画成没有」。
 */
export async function listSessionEventEpochsViaApi(
  platform: Window['platform'],
  sessionId: string
): Promise<AgentSessionEventEpochsReadResult> {
  return (await platform.agents.listSessionEventEpochs(sessionId)) as AgentSessionEventEpochsReadResult
}

export async function listSessionEventsViaApi(
  platform: Window['platform'],
  sessionId: string,
  runtimeEpoch: string
): Promise<AgentSessionEventsReadResult> {
  return (await platform.agents.listSessionEvents(sessionId, { runtimeEpoch })) as AgentSessionEventsReadResult
}

export async function listSessionEventsByRangeViaApi(
  platform: Window['platform'],
  sessionId: string,
  runtimeEpoch: string,
  fromSeq: number,
  toSeq: number
): Promise<AgentSessionEventsReadResult> {
  return (await platform.agents.listSessionEventsBySeqRange(sessionId, {
    runtimeEpoch,
    fromSeq,
    toSeq
  })) as AgentSessionEventsReadResult
}
