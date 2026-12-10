import type { McpHttpServerEvent, McpServerTool } from '../../../mcp/server'

import type { IntelligenceMcpEndpoint } from './intelligenceMcpServer'

/**
 * Owner: platform/desktop/main/mcp。
 *
 * 旁路这一侧对「观潮的 MCP 服务」的全部策略，只有三个决定：
 *
 * 1. **懒启动**：用户点开「AI（直连）」、子进程要起来时才起服务；没人要端点就没有服务。
 * 2. **工具从产品表长出来**：清单由调用方注入（`resolveProductMcpTools`），这一层不认识任何产品。
 *    一个都没有就不起服务（起了也是空壳，还会让 chief 以为自己有工具）。
 * 3. **失败必须具名，且三种能分开**：
 *    - 服务没起  `mcp-tools-empty` / `mcp-server-failed: <原因>`
 *    - 令牌不对  `mcp-auth-rejected`（服务端收到了请求但令牌不匹配）
 *    - 握不上    `mcp-handshake` 之后没有 `mcp-connected` ⇒ `mcp-handshake-incomplete`
 *    正向证据是 `mcp-connected tools=N`——这一行由**服务端真的收到了 tools/list**才打，
 *    不是我们猜它连上了。
 */

export type BypassMcpProvider = {
  /** 起服务并给出端点；返回 null ⇒ 不写配置、照常起子进程（chief 没有工具）。 */
  start: () => Promise<{ url: string; token: string } | null>
  stop: () => Promise<void>
}

export type BypassMcpProviderDeps = {
  resolveTools: () => readonly McpServerTool[]
  startServer: (input: {
    /** 传函数：每次 tools/list 现取，产品后注册的工具也能看见（2026-12-10 真机 tools=1）。 */
    tools: () => readonly McpServerTool[]
    onEvent: (event: McpHttpServerEvent) => void
  }) => Promise<IntelligenceMcpEndpoint>
  stopServer: () => Promise<void>
  /** 具名日志出口；**这里出去的每一行都不许带令牌**。 */
  log: (line: string) => void
  /** 握手观察窗口：收到 initialize 之后多久没等到 tools/list 就报「握不上」。 */
  handshakeWindowMs?: number
}

export function createBypassMcpProvider(deps: BypassMcpProviderDeps): BypassMcpProvider {
  const windowMs = deps.handshakeWindowMs ?? 8_000
  let handshakeTimer: NodeJS.Timeout | undefined
  let listed = false

  const clearHandshakeTimer = (): void => {
    if (handshakeTimer !== undefined) clearTimeout(handshakeTimer)
    handshakeTimer = undefined
  }

  return {
    start: async () => {
      const tools = deps.resolveTools()
      if (tools.length === 0) {
        // 「真的没有能暴露的工具」：不起空壳服务，界面上 chief 就是没有工具，日志里说得清。
        deps.log('mcp-tools-empty')
        return null
      }
      try {
        // 启动时看到的是快照（这行只用来对照：稍后 handshake 若变多，说明工具是后注册的）。
        deps.log(`mcp-tools tools=${tools.length} names=${tools.map((tool) => tool.name).join(',')}`)
        const endpoint = await deps.startServer({
          tools: () => deps.resolveTools(),
          onEvent: (event) => {
            if (event.kind === 'unauthorized') {
              deps.log('mcp-auth-rejected')
              return
            }
            if (event.kind === 'tool-called') {
              deps.log(`mcp-tool-called name=${event.name}`)
              return
            }
            if (event.kind === 'initialize') {
              // 名字一起打：34 变 1 时不用再猜少的是谁。
              deps.log(`mcp-handshake tools=${deps.resolveTools().length} names=${deps.resolveTools().map((tool) => tool.name).join(',')}`)
              clearHandshakeTimer()
              if (listed) return
              handshakeTimer = setTimeout(() => {
                if (listed) return
                deps.log('mcp-handshake-incomplete')
              }, windowMs)
              handshakeTimer.unref?.()
              return
            }
            listed = true
            clearHandshakeTimer()
            deps.log(`mcp-connected tools=${event.count} names=${(event.names ?? []).join(',')}`)
          }
        })
        return { url: endpoint.url, token: endpoint.token }
      } catch (error) {
        deps.log(`mcp-server-failed: ${error instanceof Error ? error.message : String(error)}`)
        return null
      }
    },
    stop: async () => {
      clearHandshakeTimer()
      listed = false
      await deps.stopServer()
    }
  }
}
