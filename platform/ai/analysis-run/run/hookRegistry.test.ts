import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks } from '../contracts/hooks'
import { AnalysisHookAmbiguousError, createAnalysisHookRegistry } from './hookRegistry'

const hooksOf = (analysisId: string, triggerKey: string): AnalysisCapabilityHooks => ({
  capabilityId: 'demo',
  analysisKind: 'market',
  analysisId,
  matchTrigger: (input) => input.triggerKey === triggerKey
    ? { capabilityId: 'demo', analysisKind: 'market', analysisId }
    : undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 1, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'profile-1',
    facts: [],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [],
    sourceHealth: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    policyVersion: 'v1'
  }),
  validateOutput: () => ({ ok: true, output: {} })
})

describe('AnalysisHookRegistry', () => {
  it('按 triggerKey 解析唯一命中，不内置任何能力清单', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooksOf('one', 'manual.one'))
    expect(registry.resolve({ triggerKey: 'manual.one' })?.match.analysisId).toBe('one')
    expect(registry.resolve({ triggerKey: 'manual.two' })).toBeUndefined()
  })

  it('同一 trigger 命中多个 definition 时 fail-closed', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooksOf('one', 'shared'))
    registry.register(hooksOf('two', 'shared'))
    expect(() => registry.resolve({ triggerKey: 'shared' })).toThrow(AnalysisHookAmbiguousError)
    expect(registry.matches({ triggerKey: 'shared' })).toHaveLength(2)
  })

  it('analysisKind 过滤与重复注册判红', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(hooksOf('one', 'manual.one'))
    expect(registry.resolve({ triggerKey: 'manual.one', analysisKind: 'news' })).toBeUndefined()
    expect(() => registry.register(hooksOf('one', 'manual.one'))).toThrow(/analysis-hook-duplicate/u)
  })
})
