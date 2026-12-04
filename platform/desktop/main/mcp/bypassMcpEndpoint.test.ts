import { afterEach, describe, expect, it, vi } from 'vitest'

import type { McpHttpServerEvent, McpServerTool } from '../../../mcp/server'
import type { IntelligenceMcpEndpoint } from './intelligenceMcpServer'

import { createBypassMcpProvider } from './bypassMcpEndpoint'

const tool: McpServerTool = {
  name: 'get_dashboard_feed_status',
  description: '每个数据源现在能不能读到',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  call: async () => ({ content: [{ type: 'text', text: '{}' }] })
}

function make(options: {
  tools?: readonly McpServerTool[]
  start?: () => Promise<IntelligenceMcpEndpoint>
  handshakeWindowMs?: number
}) {
  const logs: string[] = []
  let emit: ((event: McpHttpServerEvent) => void) | null = null
  const stopServer = vi.fn(async () => {})
  const startServer = vi.fn(async (input: { tools: readonly McpServerTool[]; onEvent: (event: McpHttpServerEvent) => void }) => {
    emit = input.onEvent
    if (options.start !== undefined) return options.start()
    return { url: 'http://127.0.0.1:53001/mcp', token: 'tok-1', port: 53001 }
  })
  const provider = createBypassMcpProvider({
    resolveTools: () => options.tools ?? [tool],
    startServer,
    stopServer,
    log: (line) => logs.push(line),
    ...(options.handshakeWindowMs === undefined ? {} : { handshakeWindowMs: options.handshakeWindowMs })
  })
  return { provider, startServer, stopServer, logs, emit: (event: McpHttpServerEvent) => emit?.(event) }
}

afterEach(() => {
  vi.useRealTimers()
})

describe('旁路的 MCP 服务：懒起 + 没有工具就不起空壳', () => {
  it('一个只读工具都没有 → 不起服务，返回 null，具名日志', async () => {
    const { provider, startServer, logs } = make({ tools: [] })
    expect(await provider.start()).toBeNull()
    expect(startServer).not.toHaveBeenCalled()
    expect(logs).toEqual(['mcp-tools-empty'])
  })

  it('起得来 → 给出端点（令牌只在返回值里，不进日志）', async () => {
    const { provider, logs } = make({})
    const endpoint = await provider.start()
    expect(endpoint).toEqual({ url: 'http://127.0.0.1:53001/mcp', token: 'tok-1' })
    expect(logs.join('\n')).not.toContain('tok-1')
  })

  it('服务起不来 → 返回 null 并报具名原因（页面照常可用，只是没有工具）', async () => {
    const { provider, logs } = make({ start: async () => { throw new Error('EADDRINUSE') } })
    expect(await provider.start()).toBeNull()
    expect(logs).toEqual(['mcp-server-failed: EADDRINUSE'])
  })
})

describe('旁路的 MCP 服务：三种失败在日志里分得开', () => {
  it('令牌不对 → mcp-auth-rejected', async () => {
    const { provider, logs, emit } = make({})
    await provider.start()
    emit({ kind: 'unauthorized' })
    expect(logs).toContain('mcp-auth-rejected')
  })

  it('握上手且列了工具 → mcp-connected tools=N（这是「它真的连上了」的唯一正向证据）', async () => {
    const { provider, logs, emit } = make({})
    await provider.start()
    emit({ kind: 'initialize' })
    emit({ kind: 'tools-listed', count: 1 })
    expect(logs).toContain('mcp-handshake tools=1')
    expect(logs).toContain('mcp-connected tools=1')
  })

  it('握手窗口内没等到 tools/list → mcp-handshake-incomplete（不是「连上了」）', async () => {
    vi.useFakeTimers()
    const { provider, logs, emit } = make({ handshakeWindowMs: 500 })
    await provider.start()
    emit({ kind: 'initialize' })
    expect(logs).not.toContain('mcp-handshake-incomplete')
    vi.advanceTimersByTime(600)
    expect(logs).toContain('mcp-handshake-incomplete')
  })

  it('窗口内列上了就不报「握不上」', async () => {
    vi.useFakeTimers()
    const { provider, logs, emit } = make({ handshakeWindowMs: 500 })
    await provider.start()
    emit({ kind: 'initialize' })
    emit({ kind: 'tools-listed', count: 1 })
    vi.advanceTimersByTime(600)
    expect(logs).not.toContain('mcp-handshake-incomplete')
  })
})

describe('旁路的 MCP 服务：退出时收掉', () => {
  it('stop 关监听；再起是新一次启动', async () => {
    const { provider, stopServer, startServer } = make({})
    await provider.start()
    await provider.stop()
    expect(stopServer).toHaveBeenCalledTimes(1)
    await provider.start()
    expect(startServer).toHaveBeenCalledTimes(2)
  })
})
