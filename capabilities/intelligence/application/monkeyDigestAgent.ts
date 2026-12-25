import { createAnalysisInvocation } from '@platform/ai/analysis-run/run/invocation'
import { resolveAnalysisAuthorRuntime } from '@platform/ai/agent/capabilities/runtime'

import { buildAnalysisTaskMessages } from '../analysis/analysisTaskMessage'
import { INTELLIGENCE_MONKEY_DIGEST_AGENT_ID } from '../agents/roles'
import type { MonkeyMainDutyTaskKind } from '../contracts/monkeySquadStatus'
import { createHotTopicsAgentTaskRunner, type HotTopicsAgentTaskRunner } from './hotTopicsAgentTask'

/**
 * 墨尾（博主帖）的模型调用构造：价值判定与 lead 判定共用这一份 invocation + 任务边界，
 * 不复制两套。两者各用各的 `runPrefix`（`monkey-blogger-value` / `monkey-blogger-lead`），
 * 每帖一个 task（`runPrefix:value:<ts>:q1`），整段持同一把进程级 bot 车道。
 */
export function createMonkeyDigestAgentTaskRunner(input: Readonly<{
  runPrefix: string
  timeoutMs?: number
  laneLog?: (event: string, fields: Readonly<Record<string, unknown>>) => void
  squadTaskKind?: MonkeyMainDutyTaskKind
}>): HotTopicsAgentTaskRunner {
  const invocation = createAnalysisInvocation({
    resolveRuntime: async () => resolveAnalysisAuthorRuntime(INTELLIGENCE_MONKEY_DIGEST_AGENT_ID),
    timeoutMs: input.timeoutMs ?? 90_000,
    buildTaskMessages: buildAnalysisTaskMessages
  })
  return createHotTopicsAgentTaskRunner({
    agentId: INTELLIGENCE_MONKEY_DIGEST_AGENT_ID,
    runPrefix: input.runPrefix,
    invocation,
    ...(input.squadTaskKind === undefined ? {} : { squadTaskKind: input.squadTaskKind }),
    ...(input.laneLog === undefined ? {} : { laneLog: input.laneLog })
  })
}
