import { describe, expect, it } from 'vitest'

import {
  configureIntelligenceRuntimeForTests,
  configuredIntelligenceRuntime
} from './intelligenceRuntime'

const repository = { getEventGroup: () => undefined, listRuns: () => [], listSnapshots: () => [] }

describe('intelligence runtime macro domain port', () => {
  it('binds projectMacroDomain late from ports.readPorts.get("macro-research")', async () => {
    const calls: unknown[] = []
    const projectMacroDomain = async (input: unknown) => { calls.push(input) }
    configureIntelligenceRuntimeForTests({
      ports: {
        productId: 'test-product',
        readPorts: {
          get: <T = unknown>(capabilityId: string): T | undefined =>
            (capabilityId === 'macro-research' ? { projectMacroDomain } : undefined) as T | undefined
        }
      },
      ownData: { repository }
    })
    try {
      const reads = configuredIntelligenceRuntime()?.reads
      expect(reads?.macroDomain).toBe(projectMacroDomain)
      const input = { asOf: '2026-12-22T00:00:00.000Z', facts: [], caveats: new Set<string>(), observations: {} }
      await reads!.macroDomain!(input as never)
      expect(calls).toEqual([input])
    } finally {
      configureIntelligenceRuntimeForTests(undefined)
    }
  })

  it('leaves macroDomain unset when the macro-research read port does not expose it', () => {
    configureIntelligenceRuntimeForTests({
      ports: { productId: 'test-product', readPorts: { get: () => undefined } },
      ownData: { repository }
    })
    try {
      expect(configuredIntelligenceRuntime()?.reads.macroDomain).toBeUndefined()
    } finally {
      configureIntelligenceRuntimeForTests(undefined)
    }
  })
})
