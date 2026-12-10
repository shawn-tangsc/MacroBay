import { randomBytes } from 'node:crypto'

import { createMcpHttpServer, type McpHttpServerHandle, type McpServerTool } from '../../../mcp/server'

/**
 * 「动作类」MCP 服务端（2026-12-10 第一笔，空 catalog）：**独立端口、独立令牌、只绑回环**。
 *
 * 为什么必须独立于 `macrobay` 那个只读服务端：
 *  - 只读面（`productMcpTools.ts:51`）是按「readOnly !== true 就 continue」过滤出来的，
 *    动作工具不能挤进那条面，否则要么谎报只读、要么让所有分析角色都看见；
 *  - 两个服务端各自一个令牌：动作服务端的令牌只在被授权的那只 bot 的能力项里出现，
 *    服务端据此就能知道「谁在调」——这是架构师要的「令牌即身份」。
 *
 * 隔离靠**谁被赋了这个能力**（ds-bot 的 bot.capabilities → 只有那只 agent 挂载这个 MCP），
 * 不是靠 preset、也不是靠 profile 级注入；证据见 `capabilities.js:566 desiredFor`。
 *
 * 第一笔只挂**空 catalog**：先证明「门关得上」（祖师爷看得见、12 只生肖看不见），
 * 再往门里放 `ask_bot`。空 catalog 也能起服务端：MCP 客户端看到零个工具是合法状态。
 */
export type AskBotMcpEndpoint = Readonly<{ url: string; token: string; port: number }>

let running: { handle: McpHttpServerHandle; token: string } | null = null
let starting: Promise<AskBotMcpEndpoint> | null = null

export async function startAskBotMcpServer(input: {
  tools?: readonly McpServerTool[]
  onEvent?: Parameters<typeof createMcpHttpServer>[0]['onEvent']
} = {}): Promise<AskBotMcpEndpoint> {
  if (running !== null) return endpointOf(running)
  if (starting !== null) return starting

  starting = (async () => {
    const token = randomBytes(24).toString('hex')
    try {
      const handle = await createMcpHttpServer({
        serverInfo: { name: 'macrobay-ask-bot', version: '0.0.1' },
        // 第一笔故意是空的：这一版验的是隔离，不是工具。
        tools: input.tools ?? [],
        token,
        ...(input.onEvent === undefined ? {} : { onEvent: input.onEvent })
      })
      running = { handle, token }
      return endpointOf(running)
    } catch (error) {
      starting = null
      throw error
    }
  })()

  try {
    return await starting
  } finally {
    starting = null
  }
}

export function getAskBotMcpEndpoint(): AskBotMcpEndpoint | null {
  return running === null ? null : endpointOf(running)
}

export async function stopAskBotMcpServer(): Promise<void> {
  const current = running
  running = null
  if (current !== null) await current.handle.close()
}

function endpointOf(current: { handle: McpHttpServerHandle; token: string }): AskBotMcpEndpoint {
  return { url: current.handle.url, token: current.token, port: current.handle.port }
}
