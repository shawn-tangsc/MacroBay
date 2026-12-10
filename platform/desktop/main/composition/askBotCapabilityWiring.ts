import { dirname } from 'node:path'

import { startAskBotMcpServer } from '../mcp/askBotMcpServer'
import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { provisionAskBotCapability } from '../bypassEmbed/bypassEmbedAskBotCapability'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readRosterMap } from '../bypassEmbed/bypassEmbedDsBotState'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import { CHANNEL_BOT_NAME } from '../bypassEmbed/bypassEmbedDsBotRoster'
import { createAskBot, createAskBotTool, listAskBotWorkflowNames } from '../bypassEmbed/bypassEmbedAskBot'
import { mapDshInvocationToAskBot } from '../bypassEmbed/bypassEmbedAskBotInvoke'
import { createDshHttpTransport } from '../dsh/dshHttpTransport'
import { createDshInvocationPort } from '../dsh/dshInvocationPort'
import { dshProcessAccess } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'
import { asAskBotDeliveryPart, deliverAskBotResult, withAskOrigin } from './askBotAsyncDelivery'
import { createAskBotFailureReporter } from './askBotFailureWiring'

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
    invoke: async (input) => {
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
    },
    // 读者当面那单没出稿：让祖师爷在同一段会话里再说一句失败（成稿路径永远不调它）。
    reportCallerFailure: createAskBotFailureReporter({ log: (event, fields) => log(event, fields) }),
    // 投递权归这里：直投回 origin 那条聊天。成稿/署名/失败句是三条不同事件，键按 `requestKey:part` 分开。
    // `duplicate` 算成功——那一份已经在手机上了，不许让产品以为没投出去而重来一遍。
    deliverAsync: async (input) => {
      const part = asAskBotDeliveryPart(input.part)
      if (part === null) {
        // 闭集外不猜：并进 deliverable 会让两条消息互相顶掉去重键。
        log('ask-bot-part-not-allowed', { requestKey: input.requestKey, part: input.part })
        return { ok: false as const, code: 'part-not-allowed' }
      }
      const result = await deliverAskBotResult({
        requestKey: input.requestKey,
        text: input.text,
        part,
        ...(input.source === undefined ? {} : { source: input.source }),
        log: (event, fields) => log(event, fields)
      })
      return result === 'delivered' || result === 'duplicate'
        ? { ok: true as const }
        : { ok: false as const, code: result }
    },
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

  // **origin 在 ask 被调用的那一刻取**（workflow 是受理即返回，工作流跑在收发那一轮之后）。
  const askWithOrigin = withAskOrigin(askBot)

  const endpoint = await startAskBotMcpServer({
    // 只有祖师爷拿得到这个工具：能力项只赋给它（callerBotId 就是它——令牌即身份）。
    tools: channelBotId === undefined ? [] : [createAskBotTool(askWithOrigin, channelBotId, listAskBotWorkflowNames) as never]
  })

  await provisionAskBotCapability({ post: poster.post, endpoint, channelBotId, log })
}

/** 退出链调用：关监听、清内存里的令牌。 */
export async function stopAskBotCapability(): Promise<void> {
  const { stopAskBotMcpServer } = await import('../mcp/askBotMcpServer')
  await stopAskBotMcpServer()
}
