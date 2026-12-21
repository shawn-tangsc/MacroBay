import { describe, expect, it } from 'vitest'

import { intelligenceAgentCapabilities } from './capabilityCatalog'
import { toManifestRegistrations } from '@platform/ai/product-tools/toManifestRegistrations'

describe('catalog → manifest derivation', () => {
  const registrations = toManifestRegistrations(intelligenceAgentCapabilities, 'market-intelligence')

  it('derives one registration per catalog entry with the same ids', () => {
    expect(registrations).toHaveLength(intelligenceAgentCapabilities.length)
    expect(registrations.map((entry) => entry.toolName)).toEqual(
      intelligenceAgentCapabilities.map((capability) => capability.id)
    )
    expect(registrations.map((entry) => entry.handlerId)).toEqual(
      intelligenceAgentCapabilities.map((capability) => capability.handlerId)
    )
    expect(registrations.every((entry) => entry.productId === 'market-intelligence')).toBe(true)
    expect(registrations.every((entry) => entry.schemaVersion === 1)).toBe(true)
  })

  it('keeps the two remaining legacy tools read-only and prompt-free', () => {
    for (const [index, capability] of intelligenceAgentCapabilities.entries()) {
      const readOnly = capability.kind === 'read' || capability.kind === 'discovery'
      expect(registrations[index].readOnly, capability.id).toBe(readOnly)
      expect(registrations[index].requiresApproval, capability.id).toBe(readOnly ? 'never' : 'always')
      expect(registrations[index].timeoutMs, capability.id).toBe(capability.timeoutMs)
    }
    expect(registrations.filter((registration) => registration.readOnly === false)).toHaveLength(0)
  })

  it('passes timeout, output cap, and schemas through unchanged', () => {
    for (const [index, capability] of intelligenceAgentCapabilities.entries()) {
      const registration = registrations[index]
      expect(registration.description).toBe(capability.description)
      expect(registration.inputSchema).toBe(capability.inputSchema)
      expect(registration.outputSchema).toBe(capability.outputSchema)
      expect(registration.timeoutMs).toBe(capability.timeoutMs)
      expect(registration.maxOutputBytes).toBe(capability.maxOutputBytes)
    }
  })

  it('derives the temporal boundary from a required asOf instead of a second declaration', () => {
    for (const registration of registrations) {
      const required = registration.inputSchema.required
      expect(registration.requiresTemporalBoundary).toBe(Array.isArray(required) && required.includes('asOf'))
    }
  })

  it('no longer carries the migrated write/handoff tools', () => {
    expect(registrations.map((registration) => registration.toolName).sort()).toEqual([
      'get_agent_roster',
      'search_release_value'
    ])
  })
})
