import { randomBytes } from 'node:crypto'

import { afterEach, describe, expect, it } from 'vitest'

import { MCP_HTTP_PATH, createMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'

/**
 * 真的起一个 HTTP 服务端、真的用 fetch 连上去——不是调函数冒充连通性。
 * 这组用例就是「一条能跑的连通性验证」的可重复版本。
 */

let handle: McpHttpServerHandle | undefined

afterEach(async () => {
  await handle?.close()
  handle = undefined
})

function rpcBody(method: string, id: number | null, params?: unknown): string {
  return JSON.stringify({ jsonrpc: '2.0', id, method, ...(params === undefined ? {} : { params }) })
}

async function post(token: string, body: string): Promise<Response> {
  return fetch(handle!.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body
  })
}

async function start(tools: Parameters<typeof createMcpHttpServer>[0]['tools']): Promise<string> {
  const token = randomBytes(16).toString('hex')
  handle = await createMcpHttpServer({
    serverInfo: { name: 'macrobay-intelligence', version: '0.0.1' },
    tools,
    token
  })
  return token
}

describe('MCP 服务端：真的连上去', () => {
  it('initialize / tools/list 走通，只列已注册的工具', async () => {
    const token = await start([
      {
        name: 'get_dashboard_feed_status',
        description: '每个数据源的开关、凭据、上次成功与最近失败码',
        inputSchema: { type: 'object', properties: {} },
        call: async () => ({ content: [{ type: 'text', text: '{}' }] })
      }
    ])

    const init = await post(token, rpcBody('initialize', 1))
    expect(init.status).toBe(200)
    const initBody = await init.json()
    expect(initBody.result.protocolVersion).toBe('2025-06-18')
    expect(initBody.result.capabilities).toEqual({ tools: {} })

    const list = await post(token, rpcBody('tools/list', 2))
    const listBody = await list.json()
    expect(listBody.result.tools.map((tool: { name: string }) => tool.name)).toEqual(['get_dashboard_feed_status'])
  })

  it('tools/call 拿到结构化结果与文本两份', async () => {
    const token = await start([
      {
        name: 'echo_state',
        description: 'echo',
        inputSchema: { type: 'object', properties: { asOf: { type: 'string' } } },
        call: async (input) => ({
          content: [{ type: 'text', text: JSON.stringify(input) }],
          structuredContent: { received: input as Record<string, unknown> }
        })
      }
    ])
    const res = await post(token, rpcBody('tools/call', 3, { name: 'echo_state', arguments: { asOf: '2026-12-04T00:00:00.000Z' } }))
    const body = await res.json()
    expect(body.result.isError).toBeUndefined()
    expect(body.result.structuredContent.received.asOf).toBe('2026-12-04T00:00:00.000Z')
  })

  it('工具抛错 → isError + 原因码（fail-closed，不是「成功但空」）', async () => {
    const token = await start([
      {
        name: 'broken',
        description: 'broken',
        inputSchema: { type: 'object', properties: {} },
        call: async () => {
          throw Object.assign(new Error('boom'), { code: 'query-failed' })
        }
      }
    ])
    const body = await (await post(token, rpcBody('tools/call', 4, { name: 'broken', arguments: {} }))).json()
    expect(body.result.isError).toBe(true)
    expect(body.result.structuredContent).toEqual({ state: 'unavailable', failureCode: 'query-failed' })
  })

  it('没有令牌 / 令牌错 → 401，且不回显任何东西', async () => {
    const token = await start([])
    const noToken = await fetch(handle!.url, { method: 'POST', body: rpcBody('tools/list', 1) })
    expect(noToken.status).toBe(401)
    const wrongToken = await post('deadbeef', rpcBody('tools/list', 2))
    expect(wrongToken.status).toBe(401)
    expect(await wrongToken.text()).not.toContain(token)
  })

  it('未知方法 → -32601；路径不对 → 404；通知 → 202 无 body', async () => {
    const token = await start([])
    const unknown = await (await post(token, rpcBody('resources/list', 5))).json()
    expect(unknown.error.code).toBe(-32601)

    const wrongPath = await fetch(`http://127.0.0.1:${handle!.port}/other`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
      body: rpcBody('tools/list', 6)
    })
    expect(wrongPath.status).toBe(404)

    const notification = await post(token, JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }))
    expect(notification.status).toBe(202)
  })

  it('只绑 127.0.0.1：地址就是回环，端口是系统分配的', async () => {
    await start([])
    expect(handle!.url.startsWith('http://127.0.0.1:')).toBe(true)
    expect(handle!.url.endsWith(MCP_HTTP_PATH)).toBe(true)
    expect(handle!.port).toBeGreaterThan(0)
  })
})

describe('MCP 服务端：工具被调用的那一行（比工具表更硬的证据）', () => {
  it('tools/call 触发一次 tool-called，名字就是被调的那把', async () => {
    const events: Array<Record<string, unknown>> = []
    const handle = await createMcpHttpServer({
      serverInfo: { name: 'probe', version: '0.0.1' },
      tools: [{
        name: 'ask_bot',
        description: 'x',
        inputSchema: { type: 'object', properties: {} },
        call: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })
      }],
      token: 'tok-call',
      onEvent: (event) => { events.push(event as unknown as Record<string, unknown>) }
    })
    await fetch(handle.url, {
      method: 'POST',
      headers: { authorization: 'Bearer tok-call', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_bot', arguments: {} } })
    })
    expect(events).toContainEqual({ kind: 'tool-called', name: 'ask_bot' })
    await handle.close()
  })
})

describe('MCP 服务端：工具清单可以是函数（产品后注册也能看见）', () => {
  it('同一台服务：先 0 个，注册后 1 个，tools/list 与 tools/call 都按当下的清单走', async () => {
    const tool = {
      name: 'late_tool',
      description: '后注册的',
      inputSchema: { type: 'object', properties: {} },
      call: async () => ({ content: [{ type: 'text' as const, text: 'ok' }] })
    }
    let current: Array<typeof tool> = []
    const handle = await createMcpHttpServer({
      serverInfo: { name: 'macrobay-intelligence', version: '0.0.1' },
      tools: () => current,
      token: 'tok-dyn'
    })
    const post = async (body: unknown): Promise<{ result?: { tools?: Array<{ name: string }> } }> => {
      const res = await fetch(handle.url, {
        method: 'POST',
        headers: { authorization: 'Bearer tok-dyn', 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
      return await res.json() as { result?: { tools?: Array<{ name: string }> } }
    }
    const first = await post({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    expect(first.result?.tools).toEqual([])
    // 后注册：真机那次就是「旁路子进程先起、产品工具后注册」。
    current = [tool]
    const second = await post({ jsonrpc: '2.0', id: 2, method: 'tools/list' })
    expect(second.result?.tools?.map((tool) => tool.name)).toEqual(['late_tool'])
    await handle.close()
  })
})

describe('MCP 服务端：连接观察点（给旁路用具名诊断）', () => {
  it('收到 initialize / tools/list / 错令牌各报一次，且事件里没有令牌', async () => {
    const events: Array<Record<string, unknown>> = []
    const token = randomBytes(16).toString('hex')
    handle = await createMcpHttpServer({
      serverInfo: { name: 'macrobay-intelligence', version: '0.0.1' },
      tools: [{
        name: 'get_dashboard_feed_status',
        description: '来源状态',
        inputSchema: { type: 'object', properties: {} },
        call: async () => ({ content: [{ type: 'text', text: '{}' }] })
      }],
      token,
      onEvent: (event) => { events.push(event as unknown as Record<string, unknown>) }
    })

    await post('wrong-token', rpcBody('initialize', 1))
    await post(token, rpcBody('initialize', 2))
    await post(token, rpcBody('tools/list', 3))

    expect(events).toEqual([
      { kind: 'unauthorized' },
      { kind: 'initialize' },
      // 名字一起报：数量对不上时能看出少了谁（只记名字，不记参数）。
      { kind: 'tools-listed', count: 1, names: ['get_dashboard_feed_status'] }
    ])
    expect(JSON.stringify(events)).not.toContain(token)
  })
})

describe('MCP 服务端：调用方标识请求头', () => {
  it('x-macrobay-caller 原样交给工具上下文；没带就是 undefined', async () => {
    const seen: Array<string | undefined> = []
    const token = randomBytes(16).toString('hex')
    handle = await createMcpHttpServer({
      serverInfo: { name: 'macrobay-intelligence', version: '0.0.1' },
      tools: [{
        name: 'echo_caller',
        description: 'echo',
        inputSchema: { type: 'object', properties: {} },
        call: async (_input, context) => {
          seen.push(context?.caller)
          return { content: [{ type: 'text', text: '{}' }] }
        }
      }],
      token
    })

    await fetch(handle.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, 'x-macrobay-caller': 'zodiac-monkey' },
      body: rpcBody('tools/call', 1, { name: 'echo_caller', arguments: {} })
    })
    await post(token, rpcBody('tools/call', 2, { name: 'echo_caller', arguments: {} }))

    expect(seen).toEqual(['zodiac-monkey', undefined])
  })
})
