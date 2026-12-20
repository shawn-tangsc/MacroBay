import { randomBytes } from 'node:crypto'

import { afterEach, describe, expect, it } from 'vitest'

import { createMcpHttpServer, type McpHttpServerHandle } from '@platform/mcp/server'

import { createDashboardFeedStatusQuery } from '@capabilities/market-watch/browser'
import { createDashboardFeedStatusMcpTool } from './mcpDashboardFeedTool'
import { toMcpReadTools } from '@platform/ai/product-tools/mcpReadTools'
import type { IntelligenceAgentCapability } from '@platform/ai/product-tools/capabilityTypes'

/**
 * 端到端：真 HTTP 服务端 + **真的产品查询实现**（`createDashboardFeedStatusQuery`）+
 * 注入的 IO。验的是「chief 真的连上来问，能不能拿到每一源的状态与失败码」。
 */

let handle: McpHttpServerHandle | undefined

afterEach(async () => {
  await handle?.close()
  handle = undefined
})

/** 用真实查询实现，只把 IO 换成可控的：两个源，一个关着、一个上次失败。 */
function realQuery(): ReturnType<typeof createDashboardFeedStatusQuery> {
  return createDashboardFeedStatusQuery({
    resolveProfile: async (sourceId) => {
      // 关着的那个源：没有启用。
      if (sourceId === 'twelve-data-market') return { enabled: false }
      return { enabled: true, credentialRef: 'ref-1' }
    },
    hasCredential: async (ref) => ref === 'ref-1',
    readNote: (key) => {
      if (key === 'realmarketapi.lastOutcome') return 'unavailable:rate-limited'
      if (key === 'realmarketapi.lastRunAtMs') return String(Date.parse('2026-12-03T08:00:00.000Z'))
      return undefined
    }
  })
}

async function startWith(toolFactory: (token: string) => Parameters<typeof createMcpHttpServer>[0]['tools']): Promise<string> {
  const token = randomBytes(16).toString('hex')
  handle = await createMcpHttpServer({
    serverInfo: { name: 'macrobay-intelligence', version: '0.0.1' },
    tools: toolFactory(token),
    token
  })
  return token
}

async function call(token: string, name: string, args: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(handle!.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name, arguments: args } })
  })
  return (await res.json()) as Record<string, unknown>
}

describe('chief 的样板工具：来源状态与缺口', () => {
  it('连上去列工具，能看到 get_dashboard_feed_status', async () => {
    const token = await startWith(() => [createDashboardFeedStatusMcpTool(realQuery())])
    const res = await fetch(handle!.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    })
    const body = (await res.json()) as { result?: { tools?: Array<{ name: string }> } }
    expect(body.result?.tools?.map((tool) => tool.name)).toEqual(['get_dashboard_feed_status'])
  })

  it('问一次：关着的源、失败的源、上次成功时刻，各说各的', async () => {
    const token = await startWith(() => [createDashboardFeedStatusMcpTool(realQuery())])
    const body = await call(token, 'get_dashboard_feed_status', {})
    const result = body.result as { structuredContent: { state: string; feeds: Array<Record<string, unknown>> } }

    expect(result.structuredContent.state).toBe('available')
    const disabled = result.structuredContent.feeds.find((feed) => feed.sourceId === 'twelve-data-market')
    expect(disabled).toMatchObject({ enabled: false })

    const failing = result.structuredContent.feeds.find((feed) => feed.sourceId === 'realmarketapi-market')
    expect(failing).toMatchObject({ enabled: true, hasCredential: true, failureCode: 'rate-limited' })
    expect(failing?.lastSuccessAtMs).toBe(Date.parse('2026-12-03T08:00:00.000Z'))
  })

  it('查询实现抛错 → isError + 原因码，不许画成「没有数据」', async () => {
    const token = await startWith(() => [
      createDashboardFeedStatusMcpTool({
        status: async () => {
          throw Object.assign(new Error('db locked'), { code: 'query-failed' })
        }
      })
    ])
    const body = await call(token, 'get_dashboard_feed_status', {})
    expect((body.result as { isError?: boolean }).isError).toBe(true)
    expect((body.result as { structuredContent?: unknown }).structuredContent).toEqual({
      state: 'unavailable',
      failureCode: 'query-failed'
    })
  })
})

describe('只读能力才进 MCP 工具表', () => {
  const capability = (id: string, kind: IntelligenceAgentCapability['kind']): IntelligenceAgentCapability => ({
    id,
    domain: 'operations',
    kind,
    title: { 'zh-CN': id, 'en-US': id },
    description: id,
    inputSchema: { type: 'object', properties: {} },
    outputSchema: { type: 'object' },
    handlerId: `handler-${id}`,
    timeoutMs: 1000,
    maxOutputBytes: 4096
  })

  it('写能力不映射；没有 handler 的能力不出现（不给空壳）', () => {
    const tools = toMcpReadTools({
      capabilities: [
        capability('get_ok', 'read'),
        capability('configure_source', 'write'),
        capability('get_no_handler', 'read')
      ],
      handlerFor: (item) => (item.id === 'get_no_handler' ? undefined : async () => ({ state: 'ok' }))
    })
    expect(tools.map((tool) => tool.name)).toEqual(['get_ok'])
  })

  it('调用把参数原样交给产品 handler，结果同时给 text 与 structuredContent', async () => {
    const seen: unknown[] = []
    const tools = toMcpReadTools({
      capabilities: [capability('get_ok', 'read')],
      handlerFor: () => async (args) => {
        seen.push(args)
        return { state: 'available', asOf: '2026-12-04T00:00:00.000Z' }
      }
    })
    const result = await tools[0]!.call({ asOf: '2026-12-04T00:00:00.000Z' })
    expect(seen).toEqual([{ asOf: '2026-12-04T00:00:00.000Z' }])
    expect(result.structuredContent).toEqual({ state: 'available', asOf: '2026-12-04T00:00:00.000Z' })
    expect(result.content[0]?.type).toBe('text')
  })
})
