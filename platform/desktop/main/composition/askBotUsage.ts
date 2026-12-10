/**
 * Owner: platform/desktop/main/composition。
 *
 * `ask_bot` 的一回合记账（`ai_token_usage`，迁移 0056）。从能力项接线里搬出来的：
 * 能力项那条路撤掉之后（2026-12-10 并入产品 MCP 服务），记账仍然要有，语义一个字没改。
 */

import type { AgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { recordAiTokenUsage, type AiTokenUsageInput } from '../../../ai/agent-platform/repositories/aiTokenUsage'

/** `preset/model` 或 `provider:model` → provider / model 两段；分不出来就都记 unknown，不猜。 */
function splitBotModel(model: string | undefined): { providerId: string; modelId: string } {
  if (model === undefined) return { providerId: 'unknown', modelId: 'unknown' }
  const separator = model.includes(':') ? ':' : '/'
  const index = model.indexOf(separator)
  if (index <= 0 || index === model.length - 1) return { providerId: 'unknown', modelId: model }
  return { providerId: model.slice(0, index), modelId: model.slice(index + 1) }
}

/**
 * `ask_bot` 的一回合记账（`ai_token_usage`，迁移 0056）。
 *
 * **观测，不是前置条件**：写失败只留日志，工具照常把已经拿到的结果交回——
 * 否则会为了记一行账把读者的结果丢掉。三态按原子性走：拿不到记 `absent`（带原因、token 全 NULL），
 * 绝不记 0；DSH 的回合只给总 usage，不给 prompt/completion 的拆分，所以那两列留 NULL 不拆。
 */
export function recordAskBotUsage(input: {
  database: AgentPlatformDatabase | undefined
  bots: ReadonlyArray<{ id: string; model?: string }>
  entry: {
    taskKind: 'channel-reply'
    requestKey: string
    callerBotId: string
    targetBotId: string
    goal: string
    at: number
    usage: number | 'absent'
  }
  log: (event: string, fields?: Record<string, unknown>) => void
}): void {
  const { database, bots, entry, log } = input
  /**
   * 合并之后没有 per-bot 令牌，**调用者不可知**（2026-12-10 架构师提、Chief 定）：
   * `callerBotId` 为空就是这种情况——记 null + identitySource:'mcp-shared'，
   * 绝不从 botName、时间或「最近一条派发」反推调用者（那是猜，猜错也查不出来）。
   */
  const identitySource: 'mcp-shared' | 'peer-token' = entry.callerBotId.trim() === '' ? 'mcp-shared' : 'peer-token'
  const actorKey = identitySource === 'mcp-shared' ? null : entry.callerBotId
  if (database === undefined) {
    log('ask-bot-usage-skipped', { requestKey: entry.requestKey, reason: 'no-database', identitySource })
    return
  }
  const model = splitBotModel(bots.find((bot) => bot.id === entry.targetBotId)?.model)
  const usage: AiTokenUsageInput['usage'] = entry.usage === 'absent'
    ? { state: 'absent', reason: 'runtime-omits-usage' }
    : { state: 'ok', reportedBy: 'dsbot-usage', totalTokens: entry.usage }
  try {
    const result = recordAiTokenUsage(database, {
      id: entry.requestKey,
      at: new Date(entry.at).toISOString(),
      unit: 'agent-turn',
      taskKind: entry.taskKind,
      taskId: entry.requestKey,
      // 一件工作 = 这一单：按工作聚合读口（summarizeAiTokenUsageByWork）用 `askbot:<requestKey>` 关联。
      workKey: `askbot:${entry.requestKey}`,
      traceId: entry.requestKey,
      botId: entry.targetBotId,
      // 「谁派的」这一列在合并后是空的：这是设计代价，不是 bug（见提交说明与台账）。
      actorKey,
      providerId: model.providerId,
      modelId: model.modelId,
      usage
    })
    if (result.state === 'duplicate') log('ask-bot-usage-duplicate', { requestKey: entry.requestKey, identitySource })
    else log('ask-bot-usage-recorded', { requestKey: entry.requestKey, identitySource })
  } catch (error) {
    log('ask-bot-usage-failed', {
      requestKey: entry.requestKey,
      identitySource,
      code: error instanceof Error ? error.message : String(error)
    })
  }
}

