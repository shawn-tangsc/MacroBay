/**
 * Owner: platform/desktop/main/composition。
 *
 * `ask_bot` 并入**产品那台** MCP 服务之后，工具本体的装配（2026-12-10 用户拍板：合并）。
 *
 * 为什么合并：能力项那条路（`capability-save` + `bot-capability`）在祖师爷身上一直没生效——
 * 它本来就有一批只读能力，而 ds-bot 只在「原本零能力」时才 reconcile（`capabilities.js:365/370`），
 * 于是 `mcp-connected` 是真的、`mount: ready` 是真的、它那一轮的工具表里没有 `ask_bot` 也是真的。
 * 用户接受代价（这只 DSH 里所有 bot 都能看见并调用 `ask_bot`），换掉那条修不好的挂载。
 *
 * 三个钉死的事实：
 *  - **服务端只此一处注册**：工具挂在 `resolveBypassTools()` 的清单里，与产品只读工具同一台；
 *  - **端点调用当刻取**：`ensureDshReady()` 在每次 `invoke` 里现取，不依赖装配期的闭包 url；
 *  - **origin 的捕获点不动**：仍在 `withAskOrigin`（ask 被调用的那一刻）。
 *
 * 已知代价（写进提交说明）：派活身份不再可验——任何 bot 调它都会被当成合法调用。
 * 翻案条件：哪天需要「按调用者拒绝」。那天要恢复的是 per-bot 鉴权，不是再开第二台服务。
 */

import { dirname } from 'node:path'

import type { McpServerTool } from '../../../mcp/server'
import type { AgentPlatformDatabase } from '../../../ai/agent-platform/db/createAgentPlatformDatabase'
import { createAskBot, createAskBotTool, listAskBotWorkflowNames, setAskBotWorkflowLog } from '../bypassEmbed/bypassEmbedAskBot'
import { mapDshInvocationToAskBot } from '../bypassEmbed/bypassEmbedAskBotInvoke'
import { askBotFailureText } from '../bypassEmbed/bypassEmbedAskBotFailureText'
import { readBotsForRoster } from '../bypassEmbed/bypassEmbedDsBotRosterInputs'
import { readRosterMap } from '../bypassEmbed/bypassEmbedDsBotState'
import { readGeneratedBypassRoles } from '../bypassEmbed/bypassEmbedGeneratedRoles'
import { ensureDshReady, dshProcessAccess } from '../dsh/dshProcessAccess'
import { createDshHttpTransport } from '../dsh/dshHttpTransport'
import { createDshInvocationPort } from '../dsh/dshInvocationPort'
import { getPlatformFetch } from '../../../network/platformFetch'
import { asAskBotDeliveryPart, deliverAskBotResult, withAskOrigin } from './askBotAsyncDelivery'
import { createAskBotFailureReporter } from './askBotFailureWiring'
import { getAskBotUsageDatabase } from './askBotUsageDatabase'
import { recordAskBotUsage } from './askBotUsage'

/**
 * 合并后**没有调用者身份**了：服务端一份令牌，谁都能调。
 * 这里记一个固定值，只用于日志与失败回告，不参与任何判断（不许假装知道是谁）。
 */
export const MACROBAY_MCP_CALLER = 'macrobay-mcp'

export function createAskBotPlatformTool(input: {
  log: (event: string, fields?: Record<string, unknown>) => void
  database?: () => AgentPlatformDatabase | null
}): McpServerTool {
  setAskBotWorkflowLog(input.log)
  const bots = () => {
    const home = dshProcessAccess()?.dshHome
    return home === undefined ? [] : readBotsForRoster(home)
  }
  const root = () => {
    const home = dshProcessAccess()?.dshHome
    return home === undefined ? undefined : dirname(home)
  }

  const askBot: ReturnType<typeof createAskBot> = createAskBot({
    roles: () => readGeneratedBypassRoles().map((role) => ({ roleId: role.id, name: role.name })),
    rosterMap: () => {
      const base = root()
      return base === undefined ? {} : readRosterMap(base)
    },
    botExists: (botId) => bots().some((bot) => bot.id === botId),
    rosterBots: () => bots().map((bot) => ({ id: bot.id, name: bot.name })),
    invoke: async (invocation) => {
      // **端点调用当刻取**：合并之后 ask_bot 与产品工具同一台服务，它在子进程起来前就已经在，
      // 那时还没有 url；等到真的有人调这把工具，DSH 一定已经 ready。
      const port = createDshInvocationPort({
        transport: createDshHttpTransport({
          resolveEndpoint: async () => {
            const url = await ensureDshReady()
            return url === undefined ? { state: 'unavailable' as const, reason: 'dsh-not-running' } : { state: 'ready' as const, url }
          },
          fetchImpl: getPlatformFetch()
        })
      })
      const result = await port.invoke({
        botId: invocation.botId,
        idempotencyKey: invocation.requestKey,
        text: invocation.goal,
        timeoutMs: invocation.timeoutMs,
        ...(invocation.signal === undefined ? {} : { signal: invocation.signal })
      })
      return mapDshInvocationToAskBot(result)
    },
    reportCallerFailure: createAskBotFailureReporter({ log: (event, fields) => input.log(event, fields) }),
    deliverAsync: async (delivery) => {
      const part = asAskBotDeliveryPart(delivery.part)
      if (part === null) {
        input.log('ask-bot-part-not-allowed', { requestKey: delivery.requestKey, part: delivery.part })
        return { ok: false as const, code: 'part-not-allowed' }
      }
      const result = await deliverAskBotResult({
        requestKey: delivery.requestKey,
        text: delivery.text,
        part,
        ...(delivery.source === undefined ? {} : { source: delivery.source }),
        log: (event, fields) => input.log(event, fields)
      })
      return result === 'delivered' || result === 'duplicate'
        ? { ok: true as const }
        : { ok: false as const, code: result }
    },
    record: (entry) => recordAskBotUsage({
      database: input.database?.() ?? getAskBotUsageDatabase(),
      bots: bots(),
      entry,
      log: input.log
    })
  })

  // origin 的捕获点不动：仍然是 ask 被调用的那一刻（workflow 是受理即返回，跑在收发那一轮之后）。
  const askWithOrigin = withAskOrigin(askBot)

  // 调用者身份传空：合并后没有 per-bot 令牌，记账会把它记成 null + identitySource:'mcp-shared'。
  const tool = createAskBotTool(askWithOrigin, listAskBotWorkflowNames, input.log)
  // 2026-12-10 真机：客户端确实调到了 ask_bot（`mcp-tool-called name=ask_bot` 出现过两次），
  // 但 `ask-bot-invoked` / `ask-bot-target-unresolved` / `ask-bot-invoke-failed` 一条都没出——
  // 说明 handler 在写那三行之前就抛了错，模型只好自己编一句「找不到对话」。
  // 这里把入口、出口与异常都留痕；异常原文**只进日志**，返回给模型的仍是我们自己的失败句。
  const callTool = tool.call
  const instrumented = Object.create(tool) as typeof tool
  instrumented.call = async (...args: Parameters<typeof callTool>) => {
    input.log('ask-bot-tool-enter', { keys: Object.keys((args[0] ?? {}) as Record<string, unknown>) })
    try {
      const result = await callTool(...args)
      input.log('ask-bot-tool-exit', { isError: result?.isError === true })
      return result
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      input.log('ask-bot-tool-failed', {
        message,
        stack: error instanceof Error ? (error.stack ?? '').split('\n').slice(0, 4).join(' | ') : ''
      })
      return {
        content: [{ type: 'text' as const, text: askBotFailureText('invoke-failed') }],
        isError: true
      }
    }
  }
  // 一行说明它挂在哪台、叫什么：合并之后**没有第二台服务了**，别让人以为还有。
  input.log('ask-bot-transport', { via: 'macrobay-mcp', tool: 'ask_bot', capability: null })
  return instrumented as unknown as McpServerTool
}
