import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks, AnalysisCapabilityHookSlots } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'
import { macroResearchCapabilityManifest } from '../capability.manifest'
import { macroResearchAnalysisHookContributions } from './hooks'

/**
 * macro-research 的分析钩子槽位贡献：身份是辰龙的 `ust-rates` 档，槽位经平台注册表合并后可解析
 * 触发来源、可读名、上下文缺口/读数、档位、对话档位与署名角色。平台不认识这份词表与触发键。
 */
const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'macro-research',
  analysisKind: 'market',
  analysisId: 'ust-rates',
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

describe('macro-research analysis hook contribution', () => {
  it('贡献身份是 macro-research 的 ust-rates 档，manifest 声明指向同一个导出', () => {
    expect(macroResearchAnalysisHookContributions).toHaveLength(1)
    expect(macroResearchAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'macro-research',
      analysisKind: 'market',
      analysisId: 'ust-rates'
    })
    expect(macroResearchCapabilityManifest.analysis?.hooks).toEqual({
      module: './analysis/hooks.ts',
      export: 'macroResearchAnalysisHookContributions'
    })
  })

  it('触发来源按产品类别词解析：曲线/利率路径/未登记 ust-rates 规则/每日兜底/手动宏观解读', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), macroResearchAnalysisHookContributions[0]!))
    expect(registry.triggerOriginOf({ triggerKey: 'signal.ust-rates.curve-shift' }))
      .toMatchObject({ category: 'treasuryYield', moduleId: 'ust-rates' })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.ust-rates.policy-path-repricing' }))
      .toMatchObject({ category: 'ratePath', moduleId: 'ust-rates' })
    // 未登记的 ust-rates 规则回落模块分类（与产品口径一致）。
    expect(registry.triggerOriginOf({ triggerKey: 'signal.ust-rates.other-rule' }))
      .toMatchObject({ category: 'treasuryYield', moduleId: 'ust-rates' })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.ust-rates.policy-path-repricing-x' }))
      .toMatchObject({ category: 'treasuryYield' })
    expect(registry.triggerOriginOf({ triggerKey: 'schedule.macro.daily' }))
      .toMatchObject({ category: 'macroDaily', matchedPrefix: 'schedule.macro.daily', moduleId: 'ust-rates' })
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'ust-rates' }))
      .toMatchObject({ category: 'macroReading', moduleId: 'ust-rates' })
    // 别的模块/不带模块的手动键不归本能力，别的模块信号也不沾光。
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh', moduleId: 'macro-calendar' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'signal.fear-greed.x', moduleId: 'fear-greed' })).toBeUndefined()
  })

  it('槽位：可读名用本包词表，缺口与读数覆盖宏观域与政策路径指标，档位/对话/署名角色齐', async () => {
    const slots: AnalysisCapabilityHookSlots = macroResearchAnalysisHookContributions[0]!.slots
    const readable = await slots.readableNames?.({} as never)
    expect(readable?.metric?.['us-10y-yield']?.['zh-CN']).toBe('美债 10 年期收益率')
    expect(readable?.subject?.['usd-index']?.['zh-CN']).toBe('美元指数')
    expect(readable?.caveat?.['policy-path-unavailable']?.['zh-CN']).toBe('政策路径数据不可用')

    const caveats = (await slots.caveats?.({} as never)) ?? []
    const caveatCodes = caveats.map((item) => item.code)
    expect(caveatCodes).toContain('policy-path-unavailable')
    expect(caveatCodes).toContain('macro-rates-mixed-observation-dates')
    expect(caveatCodes).toContain('odds-are-market-pricing')

    const metrics = (await slots.contextMetrics?.({} as never)) ?? []
    const metricCodes = new Set(metrics.map((item) => item.code))
    expect(metricCodes.has('us-10y-yield')).toBe(true)
    expect(metricCodes.has('policy-implied-probability')).toBe(true)
    // 词表里没有可读名的政策路径指标也要在可用事实集里（它在投影里真实存在）。
    expect(metricCodes.has('policy-expectation-change-24h')).toBe(true)
    for (const metric of metrics) expect(metric.factIds).toEqual([metric.code])

    expect(slots.profiles?.map((item) => item.id)).toEqual(['ust-rates', 'event-trade-plan', 'event-trade-call', 'event-trade-review'])
    expect(slots.profiles?.[0]).toMatchObject({
      triggerKeys: ['signal.ust-rates.'],
      moduleIds: ['ust-rates'],
      promptVersion: '02-ust-rates-policy-path@1'
    })
    expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual(['ust-rates'])
    expect(await slots.agentRole?.({} as never)).toMatchObject({ agentId: 'zodiac-dragon', roleKey: 'macro-calendar' })
  })

  it('本批不声明 contentChecks/selfReview/decideRun，不造空壳规则', () => {
    const slots: AnalysisCapabilityHookSlots = macroResearchAnalysisHookContributions[0]!.slots
    expect(slots.contentChecks).toBeUndefined()
    expect(slots.selfReview).toBeUndefined()
    expect(slots.decideRun).toBeUndefined()
  })
})
