import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'
import { derivativesCapabilityManifest } from '../capability.manifest'
import { derivativesAnalysisHookContributions } from './hooks'

/**
 * derivatives 分析钩子贡献：两条同身份贡献（持仓 / 费率）合并到基础钩子后进入平台注册表；
 * 平台不认识触发前缀、词表或缺口码，只按槽位声明消费。
 */
const baseHook = (analysisId: string): AnalysisCapabilityHooks => ({
  capabilityId: 'derivatives',
  analysisKind: 'market',
  analysisId,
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

describe('derivatives analysis hook contributions', () => {
  it('declares the two contributions and the manifest analysis hook module', () => {
    expect(derivativesAnalysisHookContributions).toHaveLength(2)
    expect(derivativesAnalysisHookContributions.map(item => item.analysisId).sort()).toEqual(['funding-rate', 'open-interest'])
    for (const contribution of derivativesAnalysisHookContributions) {
      expect(contribution).toMatchObject({ capabilityId: 'derivatives', analysisKind: 'market' })
    }
    expect(derivativesCapabilityManifest.analysis).toEqual({
      hooks: { module: './analysis/hooks.ts', export: 'derivativesAnalysisHookContributions' },
      hooksSwitch: { module: './analysis/hooksSwitch.ts', export: 'derivativesAnalysisHooksSwitch' }
    })
  })

  it('resolves both module signal prefixes through the registry and keeps identity', () => {
    const registry = createAnalysisHookRegistry()
    for (const contribution of derivativesAnalysisHookContributions) {
      registry.register(mergeAnalysisHookSlots(baseHook(contribution.analysisId), contribution))
    }
    expect(registry.triggerOriginOf({ triggerKey: 'signal.open-interest.oi-liquidation-proxy' })).toEqual({
      category: 'perpetualPosition',
      matchedPrefix: 'signal.open-interest.',
      moduleId: 'open-interest',
      declaredBy: { capabilityId: 'derivatives', analysisId: 'open-interest' }
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.funding-rate.funding-sign-flip' })).toEqual({
      category: 'perpetualPosition',
      matchedPrefix: 'signal.funding-rate.',
      moduleId: 'funding-rate',
      declaredBy: { capabilityId: 'derivatives', analysisId: 'funding-rate' }
    })
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'open-interest' })).toBeUndefined()
  })

  it('exposes derivatives vocabulary, caveats, context metrics, profile, dialogue and role', async () => {
    for (const contribution of derivativesAnalysisHookContributions) {
      const slots = contribution.slots
      const readable = await slots.readableNames?.({} as never)
      expect(readable?.metric?.['funding-rate-percent']?.['zh-CN']).toBe('资金费率')
      expect(readable?.metric?.['open-interest-notional-usd']?.['zh-CN']).toBe('Binance 永续持仓名义额')
      expect(readable?.positioningState?.deleveraging?.['zh-CN']).toBe('去杠杆 · 多头减仓')
      expect(readable?.caveat?.['futures-crowding-not-configured']?.['zh-CN']).toBe('合约拥挤度这一路没配置')

      expect((await slots.caveats?.({} as never))?.map(item => item.code)).toEqual([
        'futures-crowding-not-configured',
        'futures-crowding-unavailable',
        'futures-crowding-empty',
        'futures-crowding-position-unknown',
        'derivatives-premium-index-unavailable',
        'derivatives-premium-index-empty',
        'derivatives-premium-index-stale',
        'derivatives-liquidation-bands-unavailable',
        'derivatives-liquidation-bands-empty',
        'derivatives-liquidation-bands-stale',
        'derivatives-liquidation-bands-estimated',
        'derivatives-liquidation-bands-mark-price-unavailable',
        'derivatives-percentiles-unavailable',
        'derivatives-percentile-oi-insufficient-samples',
        'derivatives-percentile-funding-insufficient-samples',
        'derivatives-percentile-ratio-insufficient-samples'
      ])
      const metrics = await slots.contextMetrics?.({} as never)
      expect(metrics?.map(item => item.code)).toEqual(expect.arrayContaining([
        'funding-rate-percent',
        'open-interest-notional-usd',
        'open-interest-change-24h-pct',
        'positioning-state',
        'long-short-ratio-top-position',
        'footprint-densest-distance-pct'
      ]))
      expect(metrics?.every(item => item.factIds.length === 0)).toBe(true)

      expect(slots.profiles).toEqual([
        expect.objectContaining({ id: 'positioning', moduleIds: [contribution.analysisId] })
      ])
      expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual(['positioning'])
      expect(slots.agentRole?.({} as never)).toEqual({ agentId: 'zodiac-dog', roleKey: 'open-interest' })
      // 产品侧目前没有 derivatives 专属内容校验 / 自审规则，这两个槽位本批不声明。
      expect(slots.contentChecks).toBeUndefined()
      expect(slots.selfReview).toBeUndefined()
    }
  })
})
