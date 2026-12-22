import { describe, expect, it } from 'vitest'

import type { ProductManifest } from '../../product-manifest'
import { ProductAgentToolRegistry } from './ProductAgentToolRegistry'
import { registerCapabilityAgentTools, type CapabilityAgentToolRegistration } from './capabilityAgentTools'

const manifest = (capabilities: string[]): ProductManifest => ({
  id: 'demo-product',
  name: { 'zh-CN': '示例', 'en-US': 'Demo' },
  version: '1.0.0',
  routes: [],
  navigation: [],
  settingsSections: [],
  serviceRoutes: [],
  tools: [],
  skills: [],
  agents: [],
  capabilities,
  workflows: [],
  policies: [],
  evaluations: [],
  jobHandlers: [],
  migrations: []
})

const tool = (capabilityId: string, toolName: string): CapabilityAgentToolRegistration => ({
  capabilityId,
  toolName,
  metadata: {
    description: `tool ${toolName}`,
    inputSchema: { type: 'object' },
    outputSchema: { type: 'object' },
    schemaVersion: 1,
    readOnly: true,
    requiresTemporalBoundary: false,
    requiresApproval: 'never'
  },
  loadHandler: async () => async () => ({ state: 'available' })
})

describe('registerCapabilityAgentTools（方案 A）', () => {
  it('按产品启用能力登记工具元数据与懒加载 handler；未启用能力不注册', async () => {
    const registry = new ProductAgentToolRegistry()
    registerCapabilityAgentTools(
      registry,
      [tool('alpha', 'get_alpha'), tool('beta', 'get_beta')],
      [manifest(['alpha'])]
    )
    const tools = registry.listToolsForProduct('demo-product')
    expect(tools.map(entry => entry.toolName)).toEqual(['get_alpha'])
    expect(tools[0]).toMatchObject({ handlerId: 'demo-product.get_alpha', hasHandler: true })
    const resolved = registry.resolve('demo-product', 'get_alpha')
    await expect(resolved?.handle({}, {} as never)).resolves.toEqual({ state: 'available' })
  })

  it('同一产品启用能力里 toolName 重复时拒绝注册', () => {
    const registry = new ProductAgentToolRegistry()
    expect(() => registerCapabilityAgentTools(
      registry,
      [tool('alpha', 'same_tool'), tool('beta', 'same_tool')],
      [manifest(['alpha', 'beta'])]
    )).toThrow(/duplicated/u)
  })

  it('handler 加载失败返回具名工具错误，不静默', async () => {
    const registry = new ProductAgentToolRegistry()
    registerCapabilityAgentTools(registry, [{
      ...tool('alpha', 'broken_tool'),
      loadHandler: async () => { throw new Error('module-load-failed') }
    }], [manifest(['alpha'])])
    const resolved = registry.resolve('demo-product', 'broken_tool')
    await expect(resolved?.handle({}, {} as never)).rejects.toMatchObject({
      code: 'missing-handler'
    })
  })

  it('handlerKey 保留迁移期 handlerId 后缀', () => {
    const registry = new ProductAgentToolRegistry()
    registerCapabilityAgentTools(registry, [{
      ...tool('alpha', 'get_alpha'),
      metadata: { ...tool('alpha', 'get_alpha').metadata, handlerKey: 'get-alpha' }
    }], [manifest(['alpha'])])
    expect(registry.listToolsForProduct('demo-product')[0]?.handlerId).toBe('demo-product.get-alpha')
  })
})
