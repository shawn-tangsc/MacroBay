import { describe, expect, it } from 'vitest'

import { ProductAgentToolRegistry } from './ProductAgentToolRegistry'

describe('ProductAgentToolRegistry', () => {
  it('rejects duplicate tool registrations for the same product', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata({
      toolName: 'query_sentiment_snapshot',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.query-sentiment-snapshot',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'snapshot',
      readOnly: true,
      requiresTemporalBoundary: true,
      requiresApproval: 'on-sensitive'
    })

    expect(() =>
      registry.registerToolMetadata({
        toolName: 'query_sentiment_snapshot',
        productId: 'market-intelligence',
        handlerId: 'market-intelligence.query-sentiment-snapshot',
        inputSchema: { type: 'object' },
        outputSchema: { type: 'object' },
        schemaVersion: 1,
        description: 'duplicate',
        readOnly: true,
        requiresTemporalBoundary: true,
        requiresApproval: 'on-sensitive'
      })
    ).toThrow(/already registered/)
  })

  it('excludes installed products without declared tools or handlers', () => {
    const registry = new ProductAgentToolRegistry()
    const packages = registry.listPackages(['sample-product', 'market-intelligence'])
    expect(packages).toEqual([])
  })

  it('marks packages missing handlers as unavailable', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata({
      toolName: 'get_source_health',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.get-source-health',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'health',
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never'
    })

    const [pkg] = registry.listPackages(['market-intelligence'])
    expect(pkg?.status).toBe('missing-handler')
  })
  it('carries the localized tool title into the package descriptor', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata({
      toolName: 'get_source_health',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.get-source-health',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'health',
      title: { 'zh-CN': '情报源健康', 'en-US': 'Source health' },
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never'
    })

    const [pkg] = registry.listPackages(['market-intelligence'])
    expect(pkg?.tools[0]?.title).toEqual({ 'zh-CN': '情报源健康', 'en-US': 'Source health' })
  })
})

describe('ProductAgentToolRegistry write registrations', () => {
  const writeTool = {
    toolName: 'configure_source',
    productId: 'market-intelligence',
    handlerId: 'market-intelligence.configure-source',
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    schemaVersion: 1,
    description: 'configure',
    readOnly: false as const,
    requiresTemporalBoundary: false,
    requiresApproval: 'always' as const,
    timeoutMs: 10_000
  }

  it('accepts a mutating tool that declares an approval mode and a timeout', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata(writeTool)
    registry.registerHandler({
      productId: writeTool.productId,
      handlerId: writeTool.handlerId,
      handle: async () => ({ ok: true })
    })

    const [pkg] = registry.listPackages(['market-intelligence'])
    expect(pkg?.status).toBe('available')
    expect(pkg?.tools[0]).toMatchObject({ readOnly: false, requiresApproval: 'always' })
  })

  it('rejects a mutating tool that declares it never needs approval', () => {
    const registry = new ProductAgentToolRegistry()
    expect(() =>
      registry.registerToolMetadata({ ...writeTool, requiresApproval: 'never' })
    ).toThrow(/must not declare requiresApproval/i)
  })

  it('rejects a mutating tool without a timeout', () => {
    const registry = new ProductAgentToolRegistry()
    const { timeoutMs: _timeoutMs, ...withoutTimeout } = writeTool
    expect(() => registry.registerToolMetadata(withoutTimeout)).toThrow(/timeout/i)
  })

  it('keeps a package with mixed read and write tools available', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata({
      toolName: 'get_health',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.get-health',
      inputSchema: { type: 'object' },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'health',
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never'
    })
    registry.registerToolMetadata(writeTool)

    const [pkg] = registry.listPackages(['market-intelligence'])
    expect(pkg?.status).toBe('missing-handler')
  })
})

describe('ProductAgentToolRegistry.listResolvedRegistrations（旁路 MCP 的唯一取数口）', () => {
  const meta = (toolName: string, handlerId: string) => ({
    toolName,
    productId: 'market-intelligence',
    handlerId,
    inputSchema: { type: 'object' as const },
    outputSchema: { type: 'object' as const },
    schemaVersion: 1,
    description: toolName,
    readOnly: true,
    requiresTemporalBoundary: false,
    requiresApproval: 'never' as const
  })

  it('只返回既有声明又有处理函数的工具，按工具名稳定排序', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata(meta('query_news_sentiment', 'h1'))
    registry.registerToolMetadata(meta('get_source_health', 'h2'))
    registry.registerToolMetadata(meta('get_dashboard_feed_status', 'h3')) // 没有 handler
    registry.registerHandler({
      productId: 'market-intelligence',
      handlerId: 'h1',
      handle: async () => ({ ok: 1 })
    })
    registry.registerHandler({
      productId: 'market-intelligence',
      handlerId: 'h2',
      handle: async () => ({ ok: 2 })
    })

    const resolved = registry.listResolvedRegistrations()
    expect(resolved.map((entry) => entry.toolName)).toEqual(['get_source_health', 'query_news_sentiment'])
    expect(typeof resolved[0]!.handle).toBe('function')
  })

  it('没有处理函数的声明不出现（不给空壳工具）', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata(meta('get_source_health', 'h2'))
    expect(registry.listResolvedRegistrations()).toEqual([])
  })
})
