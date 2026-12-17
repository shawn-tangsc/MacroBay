import { randomBytes } from 'node:crypto'

import {
  createMcpHttpServer,
  type McpHttpServerEvent,
  type McpHttpServerHandle,
  type McpServerTool
} from '../../../mcp/server'

/**
 * 壳这侧 MCP 服务端的启动器（给 agent 框架提供方/DSH 主理人接线用）。
 *
 * 生命周期与边界：
 * - **按需启动**：没有人要端点就不起（不打开 agent 窗口就没有这个服务）。
 * - **单飞**：并发调用共用同一个 startup promise，起了就复用；失败清标记，可重试。
 * - **令牌每次启动随机**，只在内存里返回给启动方（启动方用它拼 DSH 的 MCP 配置），
 *   不落库、不落日志、不进任何返回值以外的结构。
 * - **退出时收干净**：`stop` 关闭监听；再次启动会得到新端口与新令牌。
 *
 * 数据：工具由调用方注入（产品的只读能力），这一层不认识任何产品。
 */

export type PlatformMcpEndpoint = {
  url: string
  token: string
  port: number
}

type Running = {
  handle: McpHttpServerHandle
  token: string
}

let running: Running | null = null
let starting: Promise<PlatformMcpEndpoint> | null = null

export async function startPlatformMcpServer(input: {
  tools: readonly McpServerTool[] | (() => readonly McpServerTool[])
  serverInfo?: { name: string; version: string }
  /** 只观察「收到了哪种请求」（不含请求内容与令牌），调用方据此留具名日志。 */
  onEvent?: (event: McpHttpServerEvent) => void
}): Promise<PlatformMcpEndpoint> {
  if (running !== null) {
    return { url: running.handle.url, token: running.token, port: running.handle.port }
  }
  if (starting !== null) return starting

  starting = (async () => {
    const token = randomBytes(24).toString('hex')
    try {
      const handle = await createMcpHttpServer({
        serverInfo: input.serverInfo ?? { name: 'macrobay-intelligence', version: '0.0.1' },
        tools: input.tools,
        token,
        ...(input.onEvent === undefined ? {} : { onEvent: input.onEvent })
      })
      running = { handle, token }
      return { url: handle.url, token, port: handle.port }
    } catch (error) {
      // 起不来就把在途标记清掉，下一次还能重试；错误原样上抛，由调用点决定怎么示错。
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

/** 已经在跑就给出端点，否则 null——调用方在拼 DSH 配置前调它。 */
export function getPlatformMcpEndpoint(): PlatformMcpEndpoint | null {
  if (running === null) return null
  return { url: running.handle.url, token: running.token, port: running.handle.port }
}

/** 退出链调用：关监听、清内存里的令牌。 */
export async function stopPlatformMcpServer(): Promise<void> {
  const current = running
  running = null
  starting = null
  if (current === null) return
  await current.handle.close()
}
