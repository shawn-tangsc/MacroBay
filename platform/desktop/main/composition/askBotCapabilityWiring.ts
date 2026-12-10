import { dirname } from 'node:path'

import { startAskBotMcpServer } from '../mcp/askBotMcpServer'
import { createDshBotPost } from '../bypassEmbed/bypassEmbedDsBotPost'
import { provisionAskBotCapability } from '../bypassEmbed/bypassEmbedAskBotCapability'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readRosterMap } from '../bypassEmbed/bypassEmbedDsBotState'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import { CHANNEL_BOT_NAME } from '../bypassEmbed/bypassEmbedDsBotRoster'
import { createAskBot, createAskBotTool, listAskBotWorkflowNames, setAskBotWorkflowLog } from '../bypassEmbed/bypassEmbedAskBot'
import { recordAiTokenUsage, type AiTokenUsageInput } from '../../../ai/agent-platform/repositories/aiTokenUsage'
import { getAskBotUsageDatabase } from './askBotUsageDatabase'
import type { AgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { mapDshInvocationToAskBot } from '../bypassEmbed/bypassEmbedAskBotInvoke'
import { createDshHttpTransport } from '../dsh/dshHttpTransport'
import { createDshInvocationPort } from '../dsh/dshInvocationPort'
import { dshProcessAccess } from '../dsh/dshProcessAccess'
import { getPlatformFetch } from '../../../network/platformFetch'
import { asAskBotDeliveryPart, deliverAskBotResult, withAskOrigin } from './askBotAsyncDelivery'
import { createAskBotFailureReporter } from './askBotFailureWiring'
import { BYPASS_MCP_SERVER_NAME } from '../bypassEmbed/bypassEmbedMcp'

/**
 * 动作能力项的接线（2026-12-10）：起动作 MCP 服务端（**这次带 ask_bot 工具**）→ 登记能力项 → 只赋给祖师爷。
 *
 * 单独成文件：`composition/bypassEmbed.ts` 已到体积门禁上限，而这段只做一次接线、不认识进程状态机。
 * 失败只留具名日志——这一笔是实验，不许拖住页面。
 */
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
  if (database === undefined) {
    log('ask-bot-usage-skipped', { requestKey: entry.requestKey, reason: 'no-database' })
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
      providerId: model.providerId,
      modelId: model.modelId,
      usage
    })
    if (result.state === 'duplicate') log('ask-bot-usage-duplicate', { requestKey: entry.requestKey })
  } catch (error) {
    log('ask-bot-usage-failed', {
      requestKey: entry.requestKey,
      code: error instanceof Error ? error.message : String(error)
    })
  }
}

export async function provisionAskBotAfterReady(
  url: string,
  log: (event: string, fields?: Record<string, unknown>) => void
): Promise<void> {
  // 注册表的日志出口：注册那一刻与这次装配都要留一行，否则真机上「到底注册没注册」只能靠猜
  // （2026-12-10 真机：祖师爷报 workflow-unknown，日志里一行证据都没有）。
  setAskBotWorkflowLog(log)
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
    // 只给 ask-bot-resolved 用：同名副本在不在、为什么选了这一个（真机靠这行不用猜）。
    rosterBots: () => bots.map((bot) => ({ id: bot.id, name: bot.name })),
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
    record: (entry) => recordAskBotUsage({ database: getAskBotUsageDatabase(), bots, entry, log })
  })

  // **origin 在 ask 被调用的那一刻取**（workflow 是受理即返回，工作流跑在收发那一轮之后）。
  const askWithOrigin = withAskOrigin(askBot)

  // 空表也要打：([]) 与有名字是两种完全不同的结论，必须能一眼分开。
  log('ask-bot-workflows', { names: listAskBotWorkflowNames() })

  const endpoint = await startAskBotMcpServer({
    // 只有祖师爷拿得到这个工具：能力项只赋给它（callerBotId 就是它——令牌即身份）。
    tools: channelBotId === undefined ? [] : [createAskBotTool(askWithOrigin, channelBotId, listAskBotWorkflowNames) as never],
    // 这台服务端也要能自证：有没有被客户端握手、列出来的工具名里有没有 ask_bot
    //（2026-12-10 真机：服务起来了、能力项也挂了，但祖师爷的工具表里没有 ask_bot，日志一行都没有）。
    onEvent: (event) => {
      if (event.kind === 'unauthorized') {
        log('ask-bot-mcp-auth-rejected', {})
        return
      }
      if (event.kind === 'initialize') {
        log('ask-bot-mcp-handshake', { tools: 1, names: 'ask_bot' })
        return
      }
      if (event.kind === 'tool-called') {
        // 客户端真的调了这把工具——比「工具表里有没有」更硬的证据。没有这一行，就是它没调。
        log('ask-bot-mcp-call', { name: event.name })
        return
      }
      log('ask-bot-mcp-connected', { tools: event.count, names: (event.names ?? []).join(',') })
    }
  })

  // 这条路的两台服务别混：产品那台走 profile 配置（serverName=macrobay，34 个工具）；
  // ask_bot 不走那里——它是按 bot 挂的能力项，只赋给祖师爷。这一行把两者一次说清。
  log('ask-bot-transport', {
    via: 'capability',
    capability: 'ask-bot',
    botId: channelBotId ?? null,
    port: new URL(endpoint.url).port,
    profileMcpServer: BYPASS_MCP_SERVER_NAME
  })
  await provisionAskBotCapability({ post: poster.post, endpoint, channelBotId, log })
}

/** 退出链调用：关监听、清内存里的令牌。 */
export async function stopAskBotCapability(): Promise<void> {
  const { stopAskBotMcpServer } = await import('../mcp/askBotMcpServer')
  await stopAskBotMcpServer()
}
