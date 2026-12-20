import { describe, expect, it } from 'vitest'

import { ProductAgentToolRegistry } from './ProductAgentToolRegistry'
import { registerProductAgentToolRegistrations } from './productAgentToolManifestRegistration'

describe('registerProductAgentToolRegistrations', () => {
  it('registers injected product tools under the owning product', () => {
    const registry = new ProductAgentToolRegistry()
    registerProductAgentToolRegistrations(registry, [{
      toolName: 'get_source_health',
      productId: 'market-intelligence',
      handlerId: 'market-intelligence.get-source-health',
      inputSchema: { type: 'object', properties: {} },
      outputSchema: { type: 'object' },
      schemaVersion: 1,
      description: 'health',
      readOnly: true,
      requiresTemporalBoundary: false,
      requiresApproval: 'never'
    }])

    expect(registry.listToolsForProduct('market-intelligence').map((tool) => tool.toolName))
      .toEqual(['get_source_health'])
  })
})
