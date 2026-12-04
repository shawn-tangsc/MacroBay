import { afterEach, describe, expect, it } from 'vitest'

import {
  getIntelligenceMcpEndpoint,
  startIntelligenceMcpServer,
  stopIntelligenceMcpServer
} from './intelligenceMcpServer'

/**
 * 启动器的三条：单飞（并发只起一个）、端点可复用、停掉之后清干净。
 * 不碰真实产品数据——工具是注入的。
 */

afterEach(async () => {
  await stopIntelligenceMcpServer()
})

const tools = [
  {
    name: 'get_dashboard_feed_status',
    description: 'test',
    inputSchema: { type: 'object', properties: {} },
    call: async () => ({ content: [{ type: 'text' as const, text: '{}' }] })
  }
]

describe('MCP 启动器', () => {
  it('并发启动只起一个，返回同一个端口与令牌', async () => {
    const [first, second] = await Promise.all([
      startIntelligenceMcpServer({ tools }),
      startIntelligenceMcpServer({ tools })
    ])
    expect(first.port).toBe(second.port)
    expect(first.token).toBe(second.token)
    expect(first.token).toHaveLength(48)
  })

  it('起来之后 getEndpoint 能拿到，停掉之后是 null，且再起是新端口', async () => {
    expect(getIntelligenceMcpEndpoint()).toBeNull()
    const first = await startIntelligenceMcpServer({ tools })
    expect(getIntelligenceMcpEndpoint()?.url).toBe(first.url)

    await stopIntelligenceMcpServer()
    expect(getIntelligenceMcpEndpoint()).toBeNull()

    const second = await startIntelligenceMcpServer({ tools })
    expect(second.url).not.toBe(first.url)
    expect(second.token).not.toBe(first.token)
  })

  it('真连一次：端点能 initialize 成功（令牌有效）', async () => {
    const endpoint = await startIntelligenceMcpServer({ tools })
    const res = await fetch(endpoint.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${endpoint.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })
    })
    expect(res.status).toBe(200)
    const body = (await res.json()) as { result?: { serverInfo?: { name: string } } }
    expect(body.result?.serverInfo?.name).toBe('macrobay-intelligence')
  })
})
