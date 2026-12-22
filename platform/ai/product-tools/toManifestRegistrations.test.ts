import { describe, expect, it } from 'vitest'

import type { IntelligenceAgentCapability } from './capabilityTypes'
import { toManifestRegistrations } from './toManifestRegistrations'

const schema = { type: 'object', additionalProperties: false, properties: {} } as const

const fixture: readonly IntelligenceAgentCapability[] = [
  {
    id: 'read_plain',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '读', 'en-US': 'Read' },
    description: 'Read a value.',
    inputSchema: schema,
    outputSchema: { type: 'object' },
    handlerId: 'fixture.read-plain',
    timeoutMs: 5_000,
    maxOutputBytes: 64 * 1024
  },
  {
    id: 'read_bounded',
    domain: 'query',
    kind: 'read',
    title: { 'zh-CN': '带边界', 'en-US': 'Bounded' },
    description: 'Read a value at a temporal boundary.',
    inputSchema: { type: 'object', additionalProperties: false, required: ['asOf'], properties: { asOf: { type: 'string' } } },
    outputSchema: { type: 'object' },
    handlerId: 'fixture.read-bounded',
    timeoutMs: 10_000,
    maxOutputBytes: 64 * 1024
  },
  {
    id: 'write_value',
    domain: 'operations',
    kind: 'write',
    title: { 'zh-CN': '写', 'en-US': 'Write' },
    description: 'Write a value.',
    inputSchema: schema,
    outputSchema: { type: 'object' },
    handlerId: 'fixture.write-value',
    timeoutMs: 15_000,
    maxOutputBytes: 64 * 1024
  },
  {
    id: 'handoff_value',
    domain: 'source-config',
    kind: 'handoff',
    title: { 'zh-CN': '交接', 'en-US': 'Handoff' },
    description: 'Send the reader to settings.',
    inputSchema: schema,
    outputSchema: { type: 'object' },
    handlerId: 'fixture.handoff-value',
    timeoutMs: 5_000,
    maxOutputBytes: 64 * 1024
  }
]

describe('catalog → manifest derivation', () => {
  const registrations = toManifestRegistrations(fixture, 'fixture-product')

  it('derives one registration per catalog entry with the same ids', () => {
    expect(registrations).toHaveLength(fixture.length)
    expect(registrations.map((entry) => entry.toolName)).toEqual(fixture.map((capability) => capability.id))
    expect(registrations.map((entry) => entry.handlerId)).toEqual(fixture.map((capability) => capability.handlerId))
    expect(registrations.every((entry) => entry.productId === 'fixture-product')).toBe(true)
    expect(registrations.every((entry) => entry.schemaVersion === 1)).toBe(true)
  })

  it('marks writes and the handoff as approval-gated and keeps read、discovery prompt-free', () => {
    for (const [index, capability] of fixture.entries()) {
      const readOnly = capability.kind === 'read' || capability.kind === 'discovery'
      expect(registrations[index].readOnly, capability.id).toBe(readOnly)
      expect(registrations[index].requiresApproval, capability.id).toBe(readOnly ? 'never' : 'always')
      expect(registrations[index].timeoutMs, capability.id).toBe(capability.timeoutMs)
    }
    expect(registrations.filter((registration) => registration.readOnly === false)).toHaveLength(2)
  })

  it('passes timeout, output cap, and schemas through unchanged', () => {
    for (const [index, capability] of fixture.entries()) {
      const registration = registrations[index]
      expect(registration.description).toBe(capability.description)
      expect(registration.inputSchema).toBe(capability.inputSchema)
      expect(registration.outputSchema).toBe(capability.outputSchema)
      expect(registration.timeoutMs).toBe(capability.timeoutMs)
      expect(registration.maxOutputBytes).toBe(capability.maxOutputBytes)
    }
  })

  it('derives the temporal boundary from a required asOf instead of a second declaration', () => {
    expect(registrations.map((registration) => registration.requiresTemporalBoundary)).toEqual([
      false, true, false, false
    ])
  })
})
