import { describe, expect, it } from 'vitest'

import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { ProductAgentToolRegistry } from '@platform/ai/product-tools/ProductAgentToolRegistry'
import { registerCapabilityAgentTools } from '@platform/ai/product-tools/capabilityAgentTools'
import { registerPlatformAgentTools } from '@platform/ai/product-tools/platformAgentTools'

import { marketIntelligenceProductManifest } from '../product.manifest'

describe('capability tool registration for market-intelligence', () => {
  it('registers capability tools plus the platform roster tool without collisions', async () => {
    const registry = new ProductAgentToolRegistry()
    registerCapabilityAgentTools(registry, capabilityTools, [marketIntelligenceProductManifest])
    registerPlatformAgentTools(registry, [marketIntelligenceProductManifest], { getAppLanguage: async () => 'zh-CN' })

    const tools = registry.listToolsForProduct('market-intelligence')
    expect(tools).toHaveLength(capabilityTools.length + 1)
    expect(tools.map((tool) => tool.toolName)).toContain('get_agent_roster')
    expect(tools.map((tool) => tool.toolName)).toContain('search_release_value')
    expect(tools.map((tool) => tool.toolName)).toEqual(expect.arrayContaining([
      'get_macro_market_snapshot',
      'get_macro_rates_snapshot',
      'get_policy_path',
      'get_square_hot_topics'
    ]))
    expect(tools.find((tool) => tool.toolName === 'get_macro_market_snapshot')).toMatchObject({
      handlerId: 'market-intelligence.get-macro-market-snapshot',
      hasHandler: true,
      readOnly: true,
      requiresTemporalBoundary: false
    })
    const resolved = registry.resolve('market-intelligence', 'get_macro_market_snapshot')
    await expect(resolved?.handle({}, {} as never)).resolves.toEqual({ state: 'unavailable' })
  })
})
