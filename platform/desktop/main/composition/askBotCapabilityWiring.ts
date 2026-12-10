import { dirname } from 'node:path'

import { startAskBotMcpServer } from '../mcp/askBotMcpServer'
import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { provisionAskBotCapability } from '../bypassEmbed/bypassEmbedAskBotCapability'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readRosterMap } from '../bypassEmbed/bypassEmbedDsBotState'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import { CHANNEL_BOT_NAME } from '../bypassEmbed/bypassEmbedDsBotRoster'
import { createAskBot, createAskBotTool } from '../bypassEmbed/bypassEmbedAskBot'
import { recordAskBotRun } from './askBotRecordSink'
import { mapDshInvocationToAskBot } from '../bypassEmbed/bypassEmbedAskBotInvoke'
import { createDshHttpTransport } from '../dsh/dshHttpTransport'
import { createDshInvocationPort } from '../dsh/dshInvocationPort'
import { dshProcessAccess } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'
import { captureOriginAtInvoke, deliverAskBotResult } from './askBotAsyncDelivery'

/**
 * 动作能力项的接线（2026-12-10）：起动作 MCP 服务端（**这次带 ask_bot 工具**）→ 登记能力项 → 只赋给祖师爷。
 *
 * 单独成文件：`composition/bypassEmbed.ts` 已到体积门禁上限，而这段只做一次接线、不认识进程状态机。
 * 失败只留具名日志——这一笔是实验，不许拖住页面。
 */
export async function provisionAskBotAfterReady(
  url: string,
  log: (event: string, fields?: Record<string, unknown>) => void
): Promise<void> {
  const home = dshProcessAccess()?.dshHome
  const poster = await createDshBotPost({ url, fetchImpl: getPlatformFetch() })
  if (!poster.ok) {
    log('ask-bot-capability-skipped', { reason: poster.kind })
    return
  }
  const bots = home === undefined ? [] : readBotsForRoster(home)
  const channelBotId = bots.find((bot) => bot.name === CHANNEL_BOT_NAME)?.id
  const root = home === undefined ? undefined : dirname(home)

  // 工具本体：目标只认花名册里的角色；调用走 DSH 的调用端口（同会话串行、幂等、watchdog 都在那一层）。
  const askBot = createAskBot({
    roles: () => readGeneratedBypassRoles().map((role) => ({ roleId: role.id, name: role.name })),
    rosterMap: () => (root === undefined ? {} : readRosterMap(root)),
    botExists: (botId) => bots.some((bot) => bot.id === botId),
    // **正当其时**：invoke 在祖师爷那一轮的工具调用里同步进来，此刻还在频道回合中，
    // 所以 origin 能现取。过了这一刻（40 秒后结果才回来）就只剩 sessionId，反查会 ambiguous。
    invoke: captureOriginAtInvoke(async (input) => {
      const port = createDshInvocationPort({
        transport: createDshHttpTransport({
          // 这一轮已经 ready 拿到 url；端口每次现建，进程重启换端口也跟得上。
          resolveEndpoint: async () => ({ state: 'ready' as const, url }),
          fetchImpl: getPlatformFetch()
        })
      })
      const result = await port.invoke({
        botId: input.botId,
        idempotencyKey: input.requestKey,
        text: input.goal,
        timeoutMs: input.timeoutMs,
        ...(input.signal === undefined ? {} : { signal: input.signal })
      })
      return mapDshInvocationToAskBot(result)
    }),
    // 40 秒窗口没拿到 → 这一单的投递权归这里：直投回 origin 那条聊天，只投一次。
    deliverAsync: async (input) => {
      await deliverAskBotResult({
        requestKey: input.requestKey,
        text: input.text,
        log: (event, fields) => log(event, fields)
      })
    },
    // 记录端口（§12）：产品侧注册实现；未注册就 no-op + 具名日志，交付照发。
    recordSink: async (entry) => { await recordAskBotRun(entry, log) },
    record: (entry) => {
      // 这一版没有落库目标：ds-bot 0.4.3 与我们的库里都没有 ai_token_usage 这张表
      // （grep `task_kind` / `ai_token_usage` 在两边都是 0 命中）。先落一条结构化日志，
      // 表由存储线开出来后，把这一行换成一次 insert 即可（字段已经齐了）。
      log('ask-bot-usage', {
        taskKind: entry.taskKind,
        callerBotId: entry.callerBotId,
        targetBotId: entry.targetBotId,
        goalLength: entry.goal.length,
        at: entry.at,
        usage: entry.usage
      })
    }
  })

  const endpoint = await startAskBotMcpServer({
    // 只有祖师爷拿得到这个工具：能力项只赋给它（callerBotId 就是它——令牌即身份）。
    tools: channelBotId === undefined ? [] : [createAskBotTool(askBot, channelBotId) as never]
  })

  await provisionAskBotCapability({ post: poster.post, endpoint, channelBotId, log })
}

/** 退出链调用：关监听、清内存里的令牌。 */
export async function stopAskBotCapability(): Promise<void> {
  const { stopAskBotMcpServer } = await import('../mcp/askBotMcpServer')
  await stopAskBotMcpServer()
}
