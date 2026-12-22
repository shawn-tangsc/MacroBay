import { describe, expect, it } from 'vitest'

import type { ProductManifest } from '../../product-manifest'
import { ProductAgentToolRegistry } from './ProductAgentToolRegistry'
import { registerPlatformAgentTools, setPlatformAgentRosterSources } from './platformAgentTools'

const manifest: ProductManifest = {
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
  capabilities: [],
  workflows: [],
  policies: [],
  evaluations: [],
  jobHandlers: [],
  migrations: []
}

describe('registerPlatformAgentTools', () => {
  it('registers the roster tool once per product and serves through injected sources', async () => {
    const registry = new ProductAgentToolRegistry()
    setPlatformAgentRosterSources({
      roles: [{
        agentId: 'fixture-agent',
        zh: '子鼠',
        en: 'Rat',
        title: 'T',
        description: 'D',
        tools: ['get_alpha']
      }],
      catalog: [{ id: 'get_alpha', title: { 'zh-CN': '甲工具', 'en-US': 'Alpha tool' } }]
    })
    try {
      registerPlatformAgentTools(registry, [manifest], { getAppLanguage: async () => 'zh-CN' })
      const tools = registry.listToolsForProduct('demo-product')
      expect(tools.map((tool) => tool.toolName)).toEqual(['get_agent_roster'])
      expect(tools[0]).toMatchObject({
        handlerId: 'demo-product.get-agent-roster',
        hasHandler: true,
        readOnly: true
      })
      const resolved = registry.resolve('demo-product', 'get_agent_roster')
      const result = await resolved!.handle({}, {} as never) as {
        agents: readonly { data: readonly { tool: string; label: string }[] }[]
      }
      expect(result.agents[0]?.data).toEqual([{ tool: 'get_alpha', label: '甲工具' }])
    } finally {
      setPlatformAgentRosterSources(undefined)
    }
  })

  it('skips when the legacy product catalog already registered the tool', () => {
    const registry = new ProductAgentToolRegistry()
    registry.registerToolMetadata({
      toolName: 'get_agent_roster',
      productId: 'demo-product',
      handlerId: 'demo-product.get-agent-roster',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'legacy',
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never'
    })
    registerPlatformAgentTools(registry, [manifest], { getAppLanguage: async () => 'zh-CN' })
    expect(registry.listToolsForProduct('demo-product')).toHaveLength(1)
    expect(registry.listToolsForProduct('demo-product')[0]?.description).toBe('legacy')
  })

  it('serves from the generated role registry and capability catalog when nothing is injected', async () => {
    const registry = new ProductAgentToolRegistry()
    setPlatformAgentRosterSources(undefined)
    registerPlatformAgentTools(registry, [manifest], { getAppLanguage: async () => 'zh-CN' })
    const resolved = registry.resolve('demo-product', 'get_agent_roster')
    const result = await resolved!.handle({}, {} as never) as { agents: readonly { agentId: string }[] }
    expect(result.agents.map((agent) => agent.agentId)).toContain('zodiac-rat')
  })
})
