import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it, vi } from 'vitest'

import type { McpServerTool } from '../../../mcp/server'
import { createLocalMcpService, type LocalMcpServerFactory } from './localMcpService'

/**
 * 本机 MCP 端点：固定端口、令牌持久、开关才监听、限流与审计。
 *
 * 判据（用户 2026-12-07）：
 * a 端口被占 → 具名失败 port-in-use（不静默换随机口）
 * b 令牌跨两次启动不变；resetToken 后旧令牌失效（这里断言服务被重启拿到新令牌）
 * c 开关 off 不监听；on 才监听
 e 审计一行；超限返回明确错误
 */

/** 夹具：只要 name 与 handler，其余字段按 MCP 工具的声明形状补上。 */
const tools = [{
  name: 'read-market',
  description: '读行情',
  inputSchema: { type: 'object' },
  handler: vi.fn(async () => ({ ok: true }))
}] as unknown as readonly McpServerTool[]

const root = () => mkdtempSync(join(tmpdir(), 'mb-mcp-'))

function fakeServer(over: { fail?: string } = {}) {
  const created: Array<{ port: number; token: string }> = []
  const handlers: Array<{ name: string; handler: (args: unknown) => Promise<unknown> }> = []
  const factory: LocalMcpServerFactory = async ({ port, token, tools: wrapped }) => {
    if (over.fail !== undefined) throw new Error(over.fail)
    created.push({ port, token })
    for (const tool of wrapped) {
      handlers.push({ name: tool.name, handler: (tool as unknown as { handler: (a: unknown) => Promise<unknown> }).handler })
    }
    return {
      url: `http://127.0.0.1:${port}/mcp`,
      port,
      close: async () => undefined
    } as never
  }
  return { factory, created, handlers }
}

describe('本机 MCP：端口与生命周期', () => {
  it('a 端口被占 → 具名失败 port-in-use，不换随机口', async () => {
    const { factory } = fakeServer({ fail: 'listen EADDRINUSE: address already in use 127.0.0.1:8790' })
    const service = createLocalMcpService({ root: root(), tools: () => tools, createServer: factory })
    const status = await service.setEnabled(true)
    expect(status.running).toBe(false)
    expect(status.lastError).toBe('port-in-use: 8790')
  })

  it('c 默认 off 不监听；on 才监听，且端口是固定的 8790', async () => {
    const { factory, created } = fakeServer()
    const service = createLocalMcpService({ root: root(), tools: () => tools, createServer: factory })
    expect(service.status().running).toBe(false)
    await service.startIfEnabled()
    expect(service.status().running).toBe(false)
    await service.setEnabled(true)
    expect(service.status().running).toBe(true)
    expect(created[0]?.port).toBe(8790)
  })
})

describe('本机 MCP：令牌持久与重置', () => {
  it('b 两次启动令牌不变；resetToken 换新并把服务重启拿到新令牌', async () => {
    const dir = root()
    const { factory, created } = fakeServer()
    const first = createLocalMcpService({ root: dir, tools: () => tools, createServer: factory })
    await first.setEnabled(true)
    const token1 = first.status().token
    expect(token1.length).toBeGreaterThanOrEqual(32)
    await first.stop()

    const second = createLocalMcpService({ root: dir, tools: () => tools, createServer: factory })
    expect(second.status().token).toBe(token1)
    await second.setEnabled(true)
    expect(created.at(-1)?.token).toBe(token1)

    const reset = await second.resetToken()
    expect(reset.token).not.toBe(token1)
    expect(created.at(-1)?.token).toBe(reset.token)
  })
})

describe('本机 MCP：关着也给地址、但不给令牌', () => {
  it('off 时 url 是配置地址、running=false、token 为空', async () => {
    const { factory } = fakeServer()
    const service = createLocalMcpService({ root: root(), tools: () => tools, createServer: factory })
    const status = service.status()
    expect(status.url).toBe('http://127.0.0.1:8790/mcp')
    expect(status.running).toBe(false)
    expect(status.token).toBe('')
  })

  it('开起来之后同一个 url，且 token 出现', async () => {
    const { factory } = fakeServer()
    const service = createLocalMcpService({ root: root(), tools: () => tools, createServer: factory })
    const on = await service.setEnabled(true)
    expect(on.url).toBe('http://127.0.0.1:8790/mcp')
    expect(on.token.length).toBeGreaterThanOrEqual(32)
  })
})

describe('本机 MCP：退出即停', () => {
  it('d stop 之后不再监听（不留孤儿端口）', async () => {
    const { factory } = fakeServer()
    const service = createLocalMcpService({ root: root(), tools: () => tools, createServer: factory })
    await service.setEnabled(true)
    expect(service.status().running).toBe(true)
    await service.stop()
    expect(service.status().running).toBe(false)
    // 地址仍返回配置地址（与是否监听无关）；running 才是「有没有在听」的判据。
    expect(service.status().url).toBe('http://127.0.0.1:8790/mcp')
  })
})

describe('本机 MCP：审计与限流', () => {
  it('e 调用落审计；超过每分钟上限返回明确错误', async () => {
    const { factory, handlers } = fakeServer()
    const clock = 0
    const service = createLocalMcpService({
      root: root(),
      tools: () => tools,
      createServer: factory,
      now: () => clock,
      rateLimitPerMinute: 2
    })
    await service.setEnabled(true)
    const call = handlers[0]!.handler
    await call({})
    await call({})
    await expect(call({})).rejects.toThrow('rate-limit: 2/min')
    const audit = service.audit()
    expect(audit).toHaveLength(3)
    expect(audit.at(-1)?.ok).toBe(false)
  })
})
