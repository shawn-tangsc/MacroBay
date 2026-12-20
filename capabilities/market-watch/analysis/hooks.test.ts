import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { marketWatchAnalysisHookContributions } from './hooks'

/**
 * market-watch 的分析钩子贡献 exemplar：
 * 槽位经生成物聚合，合并到同身份基础钩子后注册进平台注册表；平台不认识这份词表与触发键。
 */
const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'market-watch',
  analysisKind: 'market',
  analysisId: 'market-state',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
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

describe('market-watch analysis hook contribution exemplar', () => {
  it('贡献随生成物聚合，身份是本能力与市场状态分析', () => {
    expect(marketWatchAnalysisHookContributions).toHaveLength(1)
    expect(capabilityAnalysisHookContributions).toContain(marketWatchAnalysisHookContributions[0])
    expect(marketWatchAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'market-watch',
      analysisKind: 'market',
      analysisId: 'market-state'
    })
  })

  it('槽位合并后平台能解析两条触发键前缀，并可读出可读名/限制/档位/对话/署名', async () => {
    const contribution = marketWatchAnalysisHookContributions[0]!
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))
    expect(registry.triggerOriginOf({ triggerKey: 'signal.market-state.sharp-move' }))
      .toMatchObject({ category: 'market-state', matchedPrefix: 'signal.market-state.' })
    expect(registry.triggerOriginOf({ triggerKey: 'market-state.weekly.2026-W01' }))
      .toMatchObject({ category: 'market-state-weekly', matchedPrefix: 'market-state.weekly.' })
    const slots = contribution.slots
    const readable = await slots.readableNames?.()
    expect(readable?.metric?.['price-return-15m']?.['zh-CN']).toBe('15 分钟价格收益')
    expect((await slots.caveats?.())?.map(item => item.code)).toContain('cross-asset-read-failed')
    expect(slots.profiles?.map(item => item.id)).toEqual(['market-state', 'market-state-weekly'])
    expect(slots.dialogue?.profiles).toEqual(['market-state', 'market-state-weekly'])
    expect(slots.agentRole?.()).toMatchObject({ agentId: 'zodiac-rat', roleKey: 'market-state' })
  })
})
