import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'

import type { McpHttpServerEvent, McpServerInfo, McpServerTool, McpToolCallContext, McpToolCallResult } from './mcpServerTypes'

/**
 * 最小 MCP 服务端：JSON-RPC 2.0 over 回环 HTTP（streamable HTTP 的 `application/json` 应答形态）。
 *
 * 三条写死在这里的约束：
 * 1. **只绑 127.0.0.1**，端口 0（系统分配）。不提供对外监听选项——这个服务端只服务本机的旁路子进程。
 * 2. **令牌必填**：`Authorization: Bearer <token>`；比较用 `timingSafeEqual`，长度不同直接拒。
 *    令牌只在内存里，日志与响应体都不回显。
 * 3. **fail-closed**：工具抛错 → `isError: true` + 具名原因码；未知方法 → JSON-RPC -32601；
 *    没有工具 → `tools/list` 返回空数组（那是「真的没有」，不是读不到）。
 */
export const MCP_HTTP_PATH = '/mcp'
export const MCP_PROTOCOL_VERSION = '2025-06-18'

export type McpHttpServerOptions = {
  serverInfo: McpServerInfo
  /**
   * 工具清单。可以传函数：**每次 tools/list 重新求值**。
   * 2026-12-10 真机：旁路子进程先起、产品工具后注册完，快照式清单会让 chief 永远只看到
   * 先注册好的那一个（`mcp-handshake tools=1`，而产品本该 34 个）。
   */
  tools: readonly McpServerTool[] | (() => readonly McpServerTool[])
  /** 每次启动随机；只在内存里，不落库不落日志。 */
  token: string
  /** 测试用：固定端口。生产传 0（系统分配）。 */
  port?: number
  /** 连接观察点；不传就等于不观察（不影响任何行为）。 */
  onEvent?: (event: McpHttpServerEvent) => void
}

export type McpHttpServerHandle = {
  url: string
  port: number
  close: () => Promise<void>
}

type JsonRpcId = string | number | null

type JsonRpcRequest = {
  jsonrpc?: unknown
  id?: JsonRpcId
  method?: unknown
  params?: unknown
}

function json(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    // 只有本机；禁掉缓存与嗅探。
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  })
  res.end(payload)
}

function rpcError(id: JsonRpcId, code: number, message: string): Record<string, unknown> {
  return { jsonrpc: '2.0', id, error: { code, message } }
}

function tokenMatches(header: string | undefined, expected: string): boolean {
  if (typeof header !== 'string') return false
  const match = /^Bearer (.+)$/.exec(header.trim())
  if (match === null) return false
  const given = Buffer.from(match[1]!, 'utf8')
  const want = Buffer.from(expected, 'utf8')
  if (given.length !== want.length) return false
  return timingSafeEqual(given, want)
}

function readBody(req: IncomingMessage, limitBytes = 1_000_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limitBytes) {
        reject(new Error('body-too-large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

export async function createMcpHttpServer(options: McpHttpServerOptions): Promise<McpHttpServerHandle> {
  /** 每次现取：清单可能在后注册（产品工具晚于子进程启动）。 */
  const currentTools = (): readonly McpServerTool[] =>
    typeof options.tools === 'function' ? options.tools() : options.tools

  const handler = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const url = req.url ?? ''
    if (url !== MCP_HTTP_PATH) {
      json(res, 404, { error: 'not-found' })
      return
    }
    if (req.method !== 'POST') {
      json(res, 405, { error: 'method-not-allowed' })
      return
    }
    if (!tokenMatches(req.headers.authorization, options.token)) {
      // 只说「有人带错令牌来了」：不回报令牌、不回报来源。
      options.onEvent?.({ kind: 'unauthorized' })
      json(res, 401, { error: 'unauthorized' })
      return
    }

    let body: JsonRpcRequest
    try {
      body = JSON.parse(await readBody(req)) as JsonRpcRequest
    } catch {
      json(res, 400, rpcError(null, -32700, 'parse-error'))
      return
    }
    if (body === null || typeof body !== 'object' || typeof body.method !== 'string') {
      json(res, 400, rpcError(body?.id ?? null, -32600, 'invalid-request'))
      return
    }

    const method = body.method
    const id = body.id ?? null

    // 通知（没有 id）按规范不回 body；202 即可。
    if (method.startsWith('notifications/')) {
      res.writeHead(202)
      res.end()
      return
    }

    try {
      if (method === 'initialize') {
        options.onEvent?.({ kind: 'initialize' })
        json(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: { name: options.serverInfo.name, version: options.serverInfo.version }
          }
        })
        return
      }
      if (method === 'ping') {
        json(res, 200, { jsonrpc: '2.0', id, result: {} })
        return
      }
      if (method === 'tools/list') {
        const tools = currentTools()
        options.onEvent?.({ kind: 'tools-listed', count: tools.length, names: tools.map((tool) => tool.name) })
        json(res, 200, {
          jsonrpc: '2.0',
          id,
          result: {
            tools: tools.map((tool) => ({
              name: tool.name,
              description: tool.description,
              inputSchema: tool.inputSchema
            }))
          }
        })
        return
      }
      if (method === 'tools/call') {
        const params = (body.params ?? {}) as { name?: unknown; arguments?: unknown }
        const name = typeof params.name === 'string' ? params.name : ''
        options.onEvent?.({ kind: 'tool-called', name })
        const tool = currentTools().find((candidate) => candidate.name === name)
        if (tool === undefined) {
          json(res, 200, rpcError(id, -32602, `unknown-tool: ${name}`))
          return
        }
        // 调用方标识只从请求头读：没有就是匿名共享连接，不猜调用者。
        const callerHeader = req.headers['x-macrobay-caller']
        const caller = (Array.isArray(callerHeader) ? callerHeader[0] : callerHeader)?.trim()
        const callContext: McpToolCallContext | undefined = caller === undefined || caller === '' ? undefined : { caller }
        let result: McpToolCallResult
        try {
          result = await tool.call(params.arguments, callContext)
        } catch (error) {
          // fail-closed：工具抛错走 isError，不是「成功但空」。读不到就带原因码。
          const code = (error as { code?: unknown } | null)?.code
          result = {
            isError: true,
            content: [{
              type: 'text',
              text: typeof code === 'string'
                ? `读取失败：${code}`
                : `读取失败：${error instanceof Error ? error.message : String(error)}`
            }],
            structuredContent: {
              state: 'unavailable',
              failureCode: typeof code === 'string' ? code : 'handler-error'
            }
          }
        }
        json(res, 200, { jsonrpc: '2.0', id, result })
        return
      }
      json(res, 200, rpcError(id, -32601, `method-not-found: ${method}`))
    } catch (error) {
      json(res, 200, rpcError(id, -32603, error instanceof Error ? error.message : String(error)))
    }
  }

  const server: Server = createServer((req, res) => {
    void handler(req, res)
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve())
  })
  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : 0

  return {
    url: `http://127.0.0.1:${port}${MCP_HTTP_PATH}`,
    port,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      })
  }
}
