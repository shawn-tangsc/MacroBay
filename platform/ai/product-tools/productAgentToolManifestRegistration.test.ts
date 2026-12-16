import { describe, expect, it } from 'vitest'

import type { ProductManifest } from '../../product-manifest'
import { ProductAgentToolRegistry } from './ProductAgentToolRegistry'
import { registerProductAgentToolManifestMetadata } from './productAgentToolManifestRegistration'

describe('registerProductAgentToolManifestMetadata', () => {
  it('registers manifest-declared tools under the owning product', () => {
    const registry = new ProductAgentToolRegistry()
    registerProductAgentToolManifestMetadata(registry, [{
      id: 'market-intelligence',
      productAgentTools: [{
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
      }]
    }] as unknown as readonly ProductManifest[])

    expect(registry.listToolsForProduct('market-intelligence').map((tool) => tool.toolName))
      .toEqual(['get_source_health'])
  })
})
