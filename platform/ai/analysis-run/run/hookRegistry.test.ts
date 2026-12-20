import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks } from '../contracts/hooks'
import {
  AnalysisHookAmbiguousError,
  AnalysisTriggerOriginAmbiguousError,
  analysisCapabilityContributionFor,
  assembleAnalysisCapabilityHooks,
  createAnalysisHookRegistry,
  mergeAnalysisCapabilityHookContributions,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from './hookRegistry'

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

  it('按能力声明的 triggerKeys 最长前缀解析 triggerOrigin，自定义 triggerOrigin 优先', () => {
    const registry = createAnalysisHookRegistry()
    registry.register({
      ...hooksOf('market', 'manual.one'),
      triggerKeys: [
        { prefix: 'signal.market-state.', category: 'market-state', moduleId: 'market-state' },
        { prefix: 'signal.', category: 'signal' }
      ]
    })
    registry.register({
      ...hooksOf('custom', 'manual.custom'),
      triggerOrigin: (input) => input.triggerKey.startsWith('signal.custom.')
        ? { category: 'custom-signal' }
        : undefined
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.market-state.sharp-move' }))
      .toMatchObject({ category: 'market-state', matchedPrefix: 'signal.market-state.', moduleId: 'market-state' })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.ust-rates.curve-shift' }))
      .toMatchObject({ category: 'signal', matchedPrefix: 'signal.' })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.custom.any' }))
      .toMatchObject({ category: 'custom-signal' })
    expect(registry.triggerOriginOf({ triggerKey: 'manual.one' })).toBeUndefined()
  })

  it('两个能力声明同一最长前缀且类别不同时 fail-closed', () => {
    const registry = createAnalysisHookRegistry()
    registry.register({ ...hooksOf('one', 'manual.one'), triggerKeys: [{ prefix: 'signal.', category: 'a' }] })
    registry.register({ ...hooksOf('two', 'manual.two'), triggerKeys: [{ prefix: 'signal.', category: 'b' }] })
    expect(() => registry.triggerOriginOf({ triggerKey: 'signal.x' })).toThrow(AnalysisTriggerOriginAmbiguousError)
  })

  it('新槽位随注册表保留：readableNames/caveats/contextMetrics/contentChecks/selfReview/decideRun/profiles/dialogue/agentRole', () => {
    const registry = createAnalysisHookRegistry()
    registry.register({
      ...hooksOf('slots', 'manual.slots'),
      triggerKeys: [{ prefix: 'manual.', category: 'manual' }],
      decideRun: () => ({ kind: 'skip', reasonCode: 'below-threshold' }),
      contentChecks: () => [{ rule: 'demo-rule' }],
      selfReview: () => ({ verdict: 'pass' }),
      caveats: () => [{ code: 'caveat-a', availableFactIds: ['f1'] }],
      contextMetrics: () => [{ code: 'metric-a', factIds: ['f1'] }],
      readableNames: () => ({ domain: { macro: { 'zh-CN': '宏观', 'en-US': 'Macro' } } }),
      profiles: [{ id: 'profile-a', triggerKeys: ['manual.'] }],
      dialogue: { profiles: ['profile-a'] },
      agentRole: () => ({ agentId: 'agent-a', allowedTools: ['tool-a'] })
    })
    const found = registry.definitions()[0]!
    expect(found.profiles).toHaveLength(1)
    expect(found.dialogue?.profiles).toEqual(['profile-a'])
  })

  it('能力贡献的槽位按同身份并入基础钩子；身份不一致拒绝', () => {
    const base = hooksOf('market-state', 'signal.market-state.x')
    const merged = mergeAnalysisHookSlots(base, {
      capabilityId: 'demo',
      analysisKind: 'market',
      analysisId: 'market-state',
      slots: {
        triggerKeys: [{ prefix: 'signal.market-state.', category: 'market-state' }],
        caveats: () => [{ code: 'demo-caveat' }]
      }
    })
    expect(merged.triggerKeys).toEqual([{ prefix: 'signal.market-state.', category: 'market-state' }])
    expect(merged.capabilityId).toBe('demo')
    expect(merged.capabilityId === 'demo' && merged.analysisId).toBe('market-state')
    expect(() => mergeAnalysisHookSlots(base, {
      capabilityId: 'demo',
      analysisKind: 'market',
      analysisId: 'other',
      slots: {}
    })).toThrow(/analysis-hook-contribution-mismatch/u)
  })

  it('第 3 批 base：能力按方法覆盖产品过渡基础钩子，未提供的部分用兜底', async () => {
    const fallback = hooksOf('base', 'manual.base')
    const base = {
      buildPrompt: async () => ({ promptVersion: 'capability-base-v1', outputSchemaVersion: 3 as const, sections: [] })
    }
    expect(selectAnalysisCapabilityHookBase(fallback, undefined)).toBe(fallback)
    const selected = selectAnalysisCapabilityHookBase(fallback, {
      capabilityId: 'demo',
      analysisKind: 'market',
      analysisId: 'base',
      slots: {},
      base
    })
    expect(selected.matchTrigger).toBe(fallback.matchTrigger)
    expect(selected.buildSnapshot).toBe(fallback.buildSnapshot)
    expect((await selected.buildPrompt({
      run: {
        id: 'run-1', schemaVersion: 1, analysisKind: 'market', eventGroupId: 'g', snapshotId: 's',
        snapshotHash: 'h', analysisPhase: 'initial', triggerKey: 'manual.base', idempotencyKey: 'k',
        status: 'running', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
        policyVersion: 'v', promptVersion: 'v', skillVersion: 'v', outputSchemaVersion: 1, jobRunId: null,
        traceId: null, failureCode: null, failureDetailCode: null, validationMode: null, queuedAt: 't',
        startedAt: null, completedAt: null
      },
      now: 't',
      timeZone: 'UTC'
    })).promptVersion).toBe('capability-base-v1')
  })

  it('同身份贡献只取一条，重复即装配错', () => {
    const first = { capabilityId: 'demo', analysisKind: 'market', analysisId: 'base', slots: {} }
    expect(analysisCapabilityContributionFor({ capabilityId: 'demo', analysisKind: 'market', analysisId: 'base' }, [first])).toBe(first)
    expect(() => analysisCapabilityContributionFor(
      { capabilityId: 'demo', analysisKind: 'market', analysisId: 'base' },
      [first, { ...first }]
    )).toThrow(/analysis-hook-contribution-duplicate/u)
  })

  it('贡献按身份并入基础钩子；未知身份或重复贡献 fail-closed', () => {
    const base = hooksOf('base', 'manual.base')
    const contribution = {
      capabilityId: 'demo', analysisKind: 'market', analysisId: 'base',
      slots: { triggerKeys: [{ prefix: 'manual.', category: 'manual' }] }
    }
    const merged = mergeAnalysisCapabilityHookContributions([base, hooksOf('other', 'manual.other')], [contribution])
    expect(merged[0]?.triggerKeys).toEqual(contribution.slots.triggerKeys)
    expect(merged[1]?.triggerKeys).toBeUndefined()
    expect(() => mergeAnalysisCapabilityHookContributions([base], [{
      capabilityId: 'unknown', analysisKind: 'market', analysisId: 'x', slots: {}
    }])).toThrow(/analysis-hook-contribution-unknown-identity/u)
    expect(() => mergeAnalysisCapabilityHookContributions([base], [contribution, { ...contribution }]))
      .toThrow(/analysis-hook-contribution-duplicate/u)
  })

  it('四方法完整的贡献可直接装配；缺方法或重复身份 fail-closed', () => {
    const full = hooksOf('assembled', 'manual.assembled')
    const contribution = {
      capabilityId: full.capabilityId,
      analysisKind: full.analysisKind,
      analysisId: full.analysisId,
      slots: { triggerKeys: [{ prefix: 'manual.', category: 'manual' }] }
    }
    const [hook] = assembleAnalysisCapabilityHooks([{ ...contribution, base: full }])
    expect(hook?.matchTrigger({ triggerKey: 'manual.assembled' })).toMatchObject({ analysisId: 'assembled' })
    expect(hook?.triggerKeys).toEqual(contribution.slots.triggerKeys)
    expect(() => assembleAnalysisCapabilityHooks([{ ...contribution, base: { matchTrigger: full.matchTrigger } }]))
      .toThrow(/analysis-hook-base-incomplete/u)
    expect(() => assembleAnalysisCapabilityHooks([
      { ...contribution, base: full },
      { ...contribution, base: full }
    ])).toThrow(/analysis-hook-contribution-duplicate/u)
  })
})
