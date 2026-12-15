import type { AgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'

/**
 * `ask_bot` 记账要用到的平台库句柄（`agents.sqlite`，迁移 0056 的 `ai_token_usage`）。
 *
 * 为什么用进程内单例而不是一路透传参数：那个库全仓只有一个打开点（`composition/repositories.ts`），
 * 而 `composition/bypassEmbed.ts` 已经贴着 500 行上限——为传一个句柄改它的入参、再逐层往下带，
 * 会把一份只读句柄变成一条穿过四个文件的接线。这里与 `setChannelAttachmentBlobStore` /
 * `setChannelRuntimeAuditPrune` 同一个形状：装配处设一次，用的人取一次。
 *
 * 没设过（测试、极早期的 ready）时返回 `undefined`，记账那一处记 `ask-bot-usage-skipped: no-database`，
 * 不假装记过。
 */
let database: AgentPlatformDatabase | undefined

export function setAskBotUsageDatabase(next: AgentPlatformDatabase | undefined): void {
  database = next
}

export function getAskBotUsageDatabase(): AgentPlatformDatabase | undefined {
  return database
}
