/**
 * Owner: platform/desktop/main/mcp。
 *
 * 本机 MCP 端点服务：给本机客户端（例如本机的 Grok 客户端）读观潮的只读数据用。
 *
 * 与旁路那套的区别：旁路的 MCP 跟子进程同生命周期、随机端口、每次启动换令牌——那是给内部子进程用的，
 * 不适合一个「用户填一次就一直能用」的端点。这里按用户 2026-12-07 的要求做成：
 *
 * ```
 * 端口固定      默认 8790；被占用就**具名失败**（不许静默改随机口）
 * 令牌持久      首次生成后落盘（文件 0600），之后不再变；不进日志；支持重置（旧令牌立即失效）
 * 生命周期      开关 on 才监听（默认 off）；应用启动时按开关恢复，退出即停
 * 只读          工具表由调用方注入，且必须已过滤成只读（写类不许进来）
 * 审计与限流    每次调用记一行；超过 60 次/分钟返回明确错误，不吊死
 * ```
 *
 * **不导出令牌到日志**：`status()` 会带令牌（设置页要展示给用户填写），日志与错误里一律不带。
 */

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { McpHttpServerHandle, McpServerTool } from '../../../mcp/server'

export const LOCAL_MCP_PORT = 8790
export const LOCAL_MCP_RATE_LIMIT_PER_MINUTE = 60

export type LocalMcpState = {
  enabled: boolean
  token: string
}

export type LocalMcpStatus = {
  enabled: boolean
  running: boolean
  url: string | null
  token: string
  toolCount: number
  lastError: string | null
}

export type LocalMcpServerFactory = (input: {
  port: number
  token: string
  tools: readonly McpServerTool[]
  serverInfo: { name: string; version: string }
  onEvent?: (event: unknown) => void
}) => Promise<McpHttpServerHandle>

export type LocalMcpServiceDeps = {
  /** 数据目录（状态文件落在其下）。 */
  root: string
  tools: () => readonly McpServerTool[]
  createServer: LocalMcpServerFactory
  now?: () => number
  log?: (event: string, fields?: Record<string, unknown>) => void
  port?: number
  rateLimitPerMinute?: number
}

const STATE_FILE = 'local-mcp.json'
const AUDIT_KEEP = 200

export function localMcpStatePath(root: string): string {
  return join(root, STATE_FILE)
}

function readState(root: string): LocalMcpState {
  try {
    if (!existsSync(localMcpStatePath(root))) return { enabled: false, token: '' }
    const parsed = JSON.parse(readFileSync(localMcpStatePath(root), 'utf8')) as { enabled?: unknown; token?: unknown }
    return {
      enabled: parsed.enabled === true,
      token: typeof parsed.token === 'string' ? parsed.token : ''
    }
  } catch {
    return { enabled: false, token: '' }
  }
}

function writeState(root: string, state: LocalMcpState): void {
  mkdirSync(root, { recursive: true })
  writeFileSync(localMcpStatePath(root), JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
}

export function createLocalMcpService(deps: LocalMcpServiceDeps): {
  status: () => LocalMcpStatus
  setEnabled: (enabled: boolean) => Promise<LocalMcpStatus>
  resetToken: () => Promise<LocalMcpStatus>
  startIfEnabled: () => Promise<LocalMcpStatus>
  stop: () => Promise<void>
  audit: () => ReadonlyArray<{ tool: string; at: number; ok: boolean }>
} {
  const port = deps.port ?? LOCAL_MCP_PORT
  const limit = deps.rateLimitPerMinute ?? LOCAL_MCP_RATE_LIMIT_PER_MINUTE
  const now = deps.now ?? (() => Date.now())
  let state = readState(deps.root)
  let handle: McpHttpServerHandle | null = null
  let lastError: string | null = null
  let windowStart = 0
  let windowCount = 0
  const audit: Array<{ tool: string; at: number; ok: boolean }> = []

  const ensureToken = (): string => {
    if (state.token.length >= 32) return state.token
    state = { ...state, token: randomBytes(24).toString('hex') }
    writeState(deps.root, state)
    return state.token
  }

  /** 给工具包一层审计与限流（只读工具表由调用方保证）。 */
  const wrappedTools = (): readonly McpServerTool[] =>
    deps.tools().map((tool) => ({
      ...tool,
      handler: async (args: unknown) => {
        const at = now()
        if (at - windowStart >= 60_000) {
          windowStart = at
          windowCount = 0
        }
        windowCount += 1
        if (windowCount > limit) {
          audit.push({ tool: tool.name, at, ok: false })
          throw new Error(`rate-limit: ${limit}/min`)
        }
        try {
          const result = await (tool as unknown as { handler: (a: unknown) => Promise<unknown> }).handler(args)
          audit.push({ tool: tool.name, at, ok: true })
          if (audit.length > AUDIT_KEEP) audit.shift()
          deps.log?.('local-mcp.tools-call', { tool: tool.name, ms: now() - at, ok: true })
          return result
        } catch (error) {
          audit.push({ tool: tool.name, at, ok: false })
          if (audit.length > AUDIT_KEEP) audit.shift()
          deps.log?.('local-mcp.tools-call', { tool: tool.name, ms: now() - at, ok: false })
          throw error
        }
      }
    })) as readonly McpServerTool[]

  const status = (): LocalMcpStatus => ({
    enabled: state.enabled,
    running: handle !== null,
    // **地址与是否监听无关**：关着也给配置地址，用户可以先抄走再打开（设置页要置灰显示它）。
    url: `http://127.0.0.1:${port}/mcp`,
    // 令牌按平台规矩：**开关关着时不返回**（盘上那枚旧令牌不外露）。
    token: state.enabled ? state.token : '',
    toolCount: deps.tools().length,
    lastError
  })

  const stop = async (): Promise<void> => {
    if (handle === null) return
    const current = handle
    handle = null
    await current.close().catch(() => undefined)
  }

  const start = async (): Promise<LocalMcpStatus> => {
    if (handle !== null) return status()
    const tools = wrappedTools()
    try {
      handle = await deps.createServer({
        port,
        token: ensureToken(),
        tools,
        serverInfo: { name: 'macrobay-local', version: '0.0.1' }
      })
      lastError = null
      // 只打地址与端口，**不打令牌**。
      deps.log?.('local-mcp.listening', { url: handle.url, tools: tools.length })
    } catch (error) {
      handle = null
      const message = error instanceof Error ? error.message : String(error)
      // 端口被占要能被一眼认出，且**不换随机口**（换口等于用户填的地址下次失效）。
      lastError = /EADDRINUSE|address already in use/i.test(message) ? `port-in-use: ${port}` : message
      deps.log?.('local-mcp.start-failed', { reason: lastError })
    }
    return status()
  }

  return {
    status,
    setEnabled: async (enabled) => {
      state = { ...state, enabled }
      if (enabled) ensureToken()
      writeState(deps.root, state)
      if (enabled) return await start()
      await stop()
      return status()
    },
    resetToken: async () => {
      state = { ...state, token: randomBytes(24).toString('hex') }
      writeState(deps.root, state)
      // 旧令牌立即失效：重启监听让服务端拿到新令牌。
      await stop()
      if (state.enabled) return await start()
      return status()
    },
    startIfEnabled: async () => (state.enabled ? await start() : status()),
    stop,
    audit: () => audit
  }
}
