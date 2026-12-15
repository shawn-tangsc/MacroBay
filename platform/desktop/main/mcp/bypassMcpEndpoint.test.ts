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
  const startServer = vi.fn(async (input: { tools: () => readonly McpServerTool[]; onEvent: (event: McpHttpServerEvent) => void }) => {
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
    // 起服务前先打一行「这次拿到几个工具、叫什么」，失败那行紧随其后。
    expect(logs[0]).toBe('mcp-tools tools=1 names=get_dashboard_feed_status')
    expect(logs.at(-1)).toBe('mcp-server-failed: EADDRINUSE')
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
    emit({ kind: 'tools-listed', count: 1, names: ['get_dashboard_feed_status'] })
    expect(logs).toContain('mcp-handshake tools=1 names=get_dashboard_feed_status')
    expect(logs).toContain('mcp-connected tools=1 names=get_dashboard_feed_status')
  })

  it('工具名跟着握手打出来（34 变 1 时不用猜少的是谁）', async () => {
    const { provider, logs, emit } = make({})
    await provider.start()
    emit({ kind: 'initialize' })
    emit({ kind: 'tools-listed', count: 2, names: ['ask_bot', 'channel_delivery_record'] })
    expect(logs).toContain('mcp-handshake tools=1 names=get_dashboard_feed_status')
    expect(logs).toContain('mcp-connected tools=2 names=ask_bot,channel_delivery_record')
  })

  it('清单后注册也能看见：握手与 tools/list 都取当下，不是启动快照', async () => {
    let current: McpServerTool[] = []
    let emitCurrent: ((event: McpHttpServerEvent) => void) | null = null
    const startServer = vi.fn(async (input: { tools: () => readonly McpServerTool[]; onEvent: (event: McpHttpServerEvent) => void }) => {
      emitCurrent = input.onEvent
      return { url: 'http://127.0.0.1:53002/mcp', token: 'tok-2', port: 53002 }
    })
    const logs: string[] = []
    const provider = createBypassMcpProvider({
      resolveTools: () => current,
      startServer,
      stopServer: vi.fn(async () => {}),
      log: (line) => logs.push(line)
    })
    current = [tool]
    await provider.start()
    // 产品工具晚注册：从 1 变成 2。
    current = [tool, { ...tool, name: 'later' } as McpServerTool]
    const emitLate: (event: McpHttpServerEvent) => void = emitCurrent!
    emitLate({ kind: 'initialize' })
    expect(logs).toContain('mcp-handshake tools=2 names=get_dashboard_feed_status,later')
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
