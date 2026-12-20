import { describe, expect, it } from 'vitest'

import { capabilityTools } from '@capabilities/generated/capabilityTools'
import { ProductAgentToolRegistry } from '@platform/ai/product-tools/ProductAgentToolRegistry'
import { registerCapabilityAgentTools } from '@platform/ai/product-tools/capabilityAgentTools'
import { registerProductAgentToolRegistrations } from '@platform/ai/product-tools/productAgentToolManifestRegistration'

import { marketIntelligenceProductManifest } from '../../../product.manifest'
import { marketIntelligenceProductAgentTools } from '../../../productAgentTools'

describe('capability tool registration for market-intelligence', () => {
  it('adds the four capability tools without colliding with the remaining product tools', async () => {
    const registry = new ProductAgentToolRegistry()
    registerProductAgentToolRegistrations(registry, marketIntelligenceProductAgentTools)
    registerCapabilityAgentTools(registry, capabilityTools, [marketIntelligenceProductManifest])

    const tools = registry.listToolsForProduct('market-intelligence')
    expect(tools).toHaveLength(
      marketIntelligenceProductAgentTools.length + capabilityTools.length
    )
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
