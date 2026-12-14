import { afterEach, describe, expect, it } from 'vitest'

import type { ProductAgentToolResolvedRegistration } from '../../../ai/agent-platform/productTools/productAgentToolSchemas'

import { resolveProductMcpTools, setProductMcpToolSource } from './productMcpTools'

afterEach(() => {
  setProductMcpToolSource(null)
})

function registration(
  overrides: Partial<ProductAgentToolResolvedRegistration> & { toolName: string }
): ProductAgentToolResolvedRegistration {
  return {
    productId: 'market-intelligence',
    handlerId: `handler-${overrides.toolName}`,
    schemaVersion: 1,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    outputSchema: { type: 'object' },
    description: `描述 ${overrides.toolName}`,
    readOnly: true,
    requiresTemporalBoundary: false,
    requiresApproval: 'never',
    handle: async () => ({ ok: true }),
    ...overrides
  }
}

describe('产品只读能力 → MCP 工具：只暴露只读的', () => {
  it('写能力一个都不进这一层（chief 是分析角色，不是操作员）', () => {
    setProductMcpToolSource(() => [
      registration({ toolName: 'get_source_health' }),
      registration({ toolName: 'configure_intelligence_source', readOnly: false, requiresApproval: 'always', timeoutMs: 30_000 })
    ])
    const tools = resolveProductMcpTools()
    expect(tools.map((tool) => tool.name)).toEqual(['get_source_health'])
  })

  it('名字按工具名排好，顺序稳定（tools/list 每次一样，模型侧前缀不抖）', () => {
    setProductMcpToolSource(() => [
      registration({ toolName: 'query_news_sentiment' }),
      registration({ toolName: 'get_dashboard_feed_status' })
    ])
    expect(resolveProductMcpTools().map((tool) => tool.name)).toEqual([
      'get_dashboard_feed_status',
      'query_news_sentiment'
    ])
  })

  it('两个产品声明同名工具时只留第一个（同名就是同一个名字，不能互相覆盖）', () => {
    setProductMcpToolSource(() => [
      registration({ toolName: 'get_source_health', description: '第一个' }),
      registration({ toolName: 'get_source_health', productId: 'other', description: '第二个' })
    ])
    const tools = resolveProductMcpTools()
    expect(tools).toHaveLength(1)
    expect(tools[0]!.description).toBe('第一个')
  })

  it('没有来源（产品全卸载）→ 空清单，不是抛错', () => {
    setProductMcpToolSource(null)
    expect(resolveProductMcpTools()).toEqual([])
  })
})

describe('产品只读能力 → MCP 工具：结果原样透出，不许折成空', () => {
  it('四态与原因码原样进 structuredContent，不改成空数组', async () => {
    setProductMcpToolSource(() => [
      registration({
        toolName: 'get_dashboard_feed_status',
        handle: async () => ({
          state: 'available',
          feeds: [{ sourceId: 'realmarketapi-market', enabled: true, hasCredential: false, failureCode: 'credential-missing' }]
        })
      })
    ])
    const [tool] = resolveProductMcpTools()
    const result = await tool!.call({})
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toEqual({
      state: 'available',
      feeds: [{ sourceId: 'realmarketapi-market', enabled: true, hasCredential: false, failureCode: 'credential-missing' }]
    })
    // content 块是 text | image 两型（2026-12-14）：先收窄到文本块再读 `.text`。
    const firstBlock = result.content[0]
    expect(firstBlock?.type).toBe('text')
    if (firstBlock?.type !== 'text') throw new Error('这个工具的结果应当是文本块')
    expect(JSON.parse(firstBlock.text)).toEqual(result.structuredContent)
  })

  it('数组结果照旧给文本（没有 structuredContent，也不硬包一层）', async () => {
    setProductMcpToolSource(() => [
      registration({ toolName: 'query_news_sentiment', handle: async () => [{ id: 'a' }, { id: 'b' }] })
    ])
    const result = await resolveProductMcpTools()[0]!.call({})
    expect(result.structuredContent).toBeUndefined()
    const arrayBlock = result.content[0]
    expect(arrayBlock?.type).toBe('text')
    if (arrayBlock?.type !== 'text') throw new Error('数组结果应当是文本块')
    expect(JSON.parse(arrayBlock.text)).toEqual([{ id: 'a' }, { id: 'b' }])
  })

  it('产品抛错不在这里吞（让 MCP 服务端变成 isError + 原因码）', async () => {
    const failure = Object.assign(new Error('query-failed'), { code: 'query-failed' })
    setProductMcpToolSource(() => [
      registration({ toolName: 'get_source_health', handle: async () => { throw failure } })
    ])
    await expect(resolveProductMcpTools()[0]!.call({})).rejects.toThrow('query-failed')
  })

  it('声明了超时的工具超时后抛 tool-timeout（不把一次调用拖到调用方 60 秒默认超时）', async () => {
    setProductMcpToolSource(() => [
      registration({
        toolName: 'get_intelligence_timeline',
        timeoutMs: 10,
        handle: () => new Promise(() => {})
      })
    ])
    await expect(resolveProductMcpTools()[0]!.call({})).rejects.toMatchObject({ code: 'tool-timeout' })
  })
})

describe('产品只读能力 → MCP 工具：参数原样交给产品', () => {
  it('调用参数不做任何改写（时间边界是产品的事）', async () => {
    let received: unknown
    setProductMcpToolSource(() => [
      registration({
        toolName: 'get_latest_conclusion',
        requiresTemporalBoundary: true,
        handle: async (input) => { received = input; return { ok: true } }
      })
    ])
    await resolveProductMcpTools()[0]!.call({ asOf: '2026-12-04T00:00:00.000Z' })
    expect(received).toEqual({ asOf: '2026-12-04T00:00:00.000Z' })
  })
})
