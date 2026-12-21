import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHooks,
  AnalysisCapabilityPartialHookBase,
  AnalysisDecisionContext,
  AnalysisRunContext,
  AnalysisSelfReviewContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import {
  decideMarketStateRun,
  marketStateContentChecks,
  marketStateSelfReview,
  marketWatchAnalysisHookContributions
} from './hooks'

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
    expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual(['market-state', 'market-state-weekly'])
    expect(slots.agentRole?.()).toMatchObject({ agentId: 'zodiac-rat', roleKey: 'market-state' })
  })

  it('内容校验保留触发腿与背离两条领域判据，只报规则不判成败', () => {
    const validate = (input: {
      triggerKey?: string
      moduleId?: string | null
      facts?: readonly Record<string, unknown>[]
      output?: Record<string, unknown>
    }) => marketStateContentChecks({
      run: { triggerKey: input.triggerKey ?? 'signal.market-state.sharp-move-btc', moduleId: input.moduleId ?? 'market-state' },
      snapshot: { facts: input.facts ?? [] },
      output: {
        transmissionHypotheses: [],
        marketReaction: [],
        supportingEvidence: [],
        counterEvidence: [],
        directions: [],
        nextCatalysts: [],
        ...input.output
      }
    } as unknown as AnalysisValidateContext)

    const btcFact = {
      factId: 'mi-fact-btc', metric: 'price-return-15m', value: 0.4,
      domain: 'cross-asset', subject: 'BTC', evidenceRefId: 'mi-ev-btc'
    }

    expect(validate({ facts: [btcFact] })).toEqual([{
      rule: 'analysis-market-state-without-trigger-leg',
      detail: 'trigger-leg:btc'
    }])
    expect(validate({
      facts: [btcFact],
      output: { supportingEvidence: [{ evidenceRefId: 'mi-ev-btc' }] }
    })).toEqual([])
    expect(validate({
      facts: [btcFact],
      triggerKey: 'signal.market-state.reading-flip'
    })).toEqual([{
      rule: 'analysis-market-state-without-trigger-leg',
      notApplicable: [{ rule: 'analysis-market-state-without-trigger-leg', reasonCode: 'market-state-rule-has-no-leg' }]
    }])
    expect(validate({
      facts: [{ factId: 'mi-fact-divergence', metric: 'divergence-narrative-price', value: 'bearish', domain: 'cross-asset', subject: 'narrative-price', evidenceRefId: null }],
      output: { divergences: [{ pairId: 'narrative-price', stance: 'not-diverging' }] }
    })).toContainEqual({ rule: 'divergence-contradiction' })
    expect(validate({
      facts: [],
      output: { divergences: [{ pairId: 'not-a-pair', stance: 'diverging' }] }
    })).toContainEqual({ rule: 'unknown-reference' })
  })

  it('声明市场状态上下文的读数指标与周档 decideRun 原因码', async () => {
    const slots = marketWatchAnalysisHookContributions[0]!.slots
    const metrics = await slots.contextMetrics?.()
    const codes = metrics?.map(metric => metric.code) ?? []
    expect(codes).toEqual(expect.arrayContaining([
      'price-return-15m', 'dollar-index-return-24h', 'gold-price-usd-oz',
      'relative-return-2h', 'divergence-flows-price'
    ]))
    expect(new Set(codes).size).toBe(codes.length)
    expect(metrics?.find(metric => metric.code === 'price-return-15m')?.factIds).toEqual(['price-return-15m'])

    const decision = (triggerKey: string) => decideMarketStateRun({
      run: { triggerKey },
      match: { capabilityId: 'market-watch', analysisKind: 'market', analysisId: 'market-state' }
    } as unknown as AnalysisDecisionContext)
    expect(decision('signal.market-state.sharp-move-btc')).toEqual({ kind: 'proceed' })
    expect(decision('market-state.weekly.2026-W51')).toEqual({
      kind: 'not-applicable', reasonCode: 'market-state-weekly'
    })
    expect(decision('manual.refresh')).toEqual({ kind: 'proceed' })
  })

  it('市场状态没有自审回合：槽位存在且返回 undefined（行为不变）', async () => {
    const slots = marketWatchAnalysisHookContributions[0]!.slots
    expect(slots.selfReview).toBeTypeOf('function')
    expect(marketStateSelfReview({} as unknown as AnalysisSelfReviewContext)).toBeUndefined()
    expect(await slots.selfReview?.({} as unknown as AnalysisSelfReviewContext)).toBeUndefined()
  })

  it('base 先交 matchTrigger/buildPrompt，按触发键分盘中与周档', async () => {
    const base: AnalysisCapabilityPartialHookBase = marketWatchAnalysisHookContributions[0]!.base ?? {}
    expect(base).toMatchObject({
      matchTrigger: expect.any(Function),
      buildPrompt: expect.any(Function),
      validateOutput: expect.any(Function)
    })
    expect(base.buildSnapshot).toEqual(expect.any(Function))

    expect(base.matchTrigger?.({ triggerKey: 'signal.market-state.sharp-move-btc' })).toMatchObject({
      capabilityId: 'market-watch', analysisKind: 'market', analysisId: 'market-state', profileId: 'market-state'
    })
    expect(base.matchTrigger?.({ triggerKey: 'manual.refresh', moduleId: 'market-state' })).toMatchObject({ profileId: 'market-state' })
    expect(base.matchTrigger?.({ triggerKey: 'manual.initial', moduleId: 'market-state' })).toMatchObject({ profileId: 'market-state' })
    expect(base.matchTrigger?.({ triggerKey: 'market-state.weekly.2026-W51' })).toMatchObject({ profileId: 'market-state-weekly' })
    expect(base.matchTrigger?.({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(base.matchTrigger?.({ triggerKey: 'manual.refresh', moduleId: 'market-open' })).toBeUndefined()
    expect(base.matchTrigger?.({ triggerKey: 'schedule.asia.open' })).toBeUndefined()

    const context = (triggerKey: string): AnalysisRunContext => ({
      run: { id: 'run-1', analysisKind: 'market', triggerKey, eventGroupId: 'group-1' } as AnalysisRunContext['run'],
      now: '2026-12-20T00:00:00.000Z',
      timeZone: 'Asia/Shanghai',
      getLanguage: async () => 'zh-CN'
    })
    const intraday = await base.buildPrompt?.(context('signal.market-state.sharp-move-btc'))
    expect(intraday?.profileId).toBe('market-state')
    expect(intraday?.promptVersion).toBe('market-state-v1')
    expect(intraday?.sections.map(section => section.id)).toEqual(['guide', 'profile', 'questions', 'slices'])
    expect(intraday?.sections[1]?.text).toContain('档位：market-state')
    expect(intraday?.outputContract).toBeTypeOf('string')
    // §4.1.15 ①：outputContract 只给领域扩展，不再重复平台的整份 schema 示例。
    const extension = JSON.parse(intraday?.outputContract ?? '{}') as Record<string, unknown>
    expect(extension).toHaveProperty('divergences')
    expect(extension).not.toHaveProperty('conclusion')
    expect(extension).not.toHaveProperty('knownFacts')
    expect(extension).not.toHaveProperty('evidenceRefs')
    // 领域规则是切前 prompt 里带领域名的旧规则原文（权衡引用、价格反应准入与覆盖率、日历事件键、
    // 背离、分析顺序）；共享规则/共享骨架由平台渲染层补齐。
    expect(intraday?.systemRules).toHaveLength(7)
    expect(intraday?.systemRules?.some(rule => rule.startsWith('**权衡的形状是引用**'))).toBe(true)
    expect(intraday?.systemRules?.some(rule => rule.startsWith('nextCatalysts 每条若指向'))).toBe(true)
    expect(intraday?.systemRules?.some(rule => rule.startsWith('分析顺序必须是'))).toBe(true)
    expect(intraday?.systemRules?.some(rule => rule.includes('marketReactionEligible'))).toBe(true)
    expect(intraday?.systemRules?.some(rule => rule.includes('divergences'))).toBe(true)

    const weekly = await base.buildPrompt?.(context('market-state.weekly.2026-W51'))
    expect(weekly?.profileId).toBe('market-state-weekly')
    expect(weekly?.promptVersion).toBe('market-state-weekly-v1')
  })

  it('base.validateOutput 走平台校验：非对象输出按输出形状拒绝', async () => {
    const base = marketWatchAnalysisHookContributions[0]!.base
    const verdict = await base?.validateOutput?.({
      run: { id: 'run-1', analysisKind: 'market', triggerKey: 'signal.market-state.sharp-move-btc', eventGroupId: 'group-1' },
      now: '2026-12-20T00:00:00.000Z',
      timeZone: 'Asia/Shanghai',
      snapshot: { facts: [], evidenceRefs: [], missingDomains: [], caveats: [], change: undefined, trigger: undefined },
      output: {}
    } as unknown as AnalysisValidateContext)
    expect(verdict).toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
  })

  it('四项交齐后全部取代产品过渡基座', () => {
    const fallback = baseHook()
    const contribution = marketWatchAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    expect(selected.buildSnapshot).toBe(contribution.base?.buildSnapshot)
    expect(selected.validateOutput).toBe(contribution.base?.validateOutput)
    expect(selected.matchTrigger).toBe(contribution.base?.matchTrigger)
    expect(selected.buildPrompt).toBe(contribution.base?.buildPrompt)
  })
})
