import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHookContribution,
  AnalysisCapabilityHooks,
  AnalysisCapabilityPartialHookBase
} from '@platform/ai/analysis-run/contracts/hooks'
import {
  createAnalysisHookRegistry,
  mergeAnalysisHookSlots,
  selectAnalysisCapabilityHookBase
} from '@platform/ai/analysis-run/run/hookRegistry'

import { MARKET_OPEN_ROOSTER_AGENT_ID } from '../agents/roles'
import { marketOpenAnalysisHookContributions } from './hooks'

const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'market-open',
  analysisKind: 'market',
  analysisId: 'daily-strategy',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'daily-strategy@1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'daily-strategy',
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

describe('market-open 能力分析钩子贡献（新档）', () => {
  it('身份是 market-open / market / daily-strategy 与 intraday-review，旧五问档不再贡献', () => {
    expect(marketOpenAnalysisHookContributions).toHaveLength(2)
    expect(marketOpenAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'daily-strategy'
    })
    expect(marketOpenAnalysisHookContributions[1]).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'intraday-review'
    })
  })

  it('只声明 08:00 新触发键，旧三场不再匹配', () => {
    const contribution = marketOpenAnalysisHookContributions[0]!
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))
    expect(registry.triggerOriginOf({ triggerKey: 'schedule.daily.open' })).toMatchObject({
      category: 'scheduledOpen',
      matchedPrefix: 'schedule.daily.open',
      moduleId: null
    })
    for (const legacy of ['schedule.asia.open', 'schedule.europe.open', 'schedule.us.open']) {
      expect(registry.triggerOriginOf({ triggerKey: legacy })).toBeUndefined()
    }
    expect(registry.triggerOriginOf({ triggerKey: 'manual.refresh' })).toBeUndefined()
    expect(contribution.slots.triggerKeys?.map(item => item.prefix)).toEqual(['schedule.daily.open'])
    const intraday = marketOpenAnalysisHookContributions[1]!
    registry.register(mergeAnalysisHookSlots({ ...baseHook(), analysisId: 'intraday-review' }, intraday))
    expect(registry.triggerOriginOf({ triggerKey: 'market-open.intraday-review' })).toMatchObject({
      category: 'intradayReview',
      matchedPrefix: 'market-open.intraday-review',
      moduleId: null
    })
    expect(intraday.base?.matchTrigger?.({ triggerKey: 'market-open.intraday-review' })).toMatchObject({
      analysisId: 'intraday-review'
    })
    expect(intraday.base?.matchTrigger?.({ triggerKey: 'schedule.daily.open' })).toBeUndefined()
  })

  it('slots 与 base 都由新档提供：没有对话档，有四个基础钩子', async () => {
    const contribution = marketOpenAnalysisHookContributions[0]!
    const slots = contribution.slots
    expect((slots as Record<string, unknown>).dialogue).toBeUndefined()
    expect(slots.profiles).toHaveLength(1)
    expect(slots.profiles?.[0]).toMatchObject({
      id: 'daily-strategy',
      triggerKeys: ['schedule.daily.open', 'manual.refresh', 'manual.initial'],
      promptVersion: 'daily-strategy@1'
    })
    expect(slots.agentRole?.()).toMatchObject({
      agentId: MARKET_OPEN_ROOSTER_AGENT_ID,
      roleKey: 'scheduledOpen'
    })
    const base: AnalysisCapabilityPartialHookBase = contribution.base ?? {}
    expect(base).toMatchObject({
      matchTrigger: expect.any(Function),
      buildPrompt: expect.any(Function),
      buildSnapshot: expect.any(Function),
      validateOutput: expect.any(Function)
    })
    expect(base.matchTrigger?.({ triggerKey: 'schedule.daily.open' })).toMatchObject({
      capabilityId: 'market-open',
      analysisKind: 'market',
      analysisId: 'daily-strategy',
      profileId: 'daily-strategy'
    })
    expect(base.matchTrigger?.({ triggerKey: 'schedule.europe.open' })).toBeUndefined()
    expect(base.matchTrigger?.({ triggerKey: 'manual.refresh' })).toMatchObject({ analysisId: 'daily-strategy' })
  })

  it('只给两个方法时，合并后 buildSnapshot/validateOutput 仍是产品基座', () => {
    const fallback = baseHook()
    const full = marketOpenAnalysisHookContributions[0]!
    const partial: AnalysisCapabilityHookContribution = { ...full, base: { matchTrigger: full.base?.matchTrigger, buildPrompt: full.base?.buildPrompt } }
    const selected = selectAnalysisCapabilityHookBase(fallback, partial)
    expect(selected.buildSnapshot).toBe(fallback.buildSnapshot)
    expect(selected.validateOutput).toBe(fallback.validateOutput)
  })

  it('给了的四个方法都取代产品基座', () => {
    const fallback = baseHook()
    const contribution = marketOpenAnalysisHookContributions[0]!
    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    expect(selected.matchTrigger).toBe(contribution.base?.matchTrigger)
    expect(selected.buildPrompt).toBe(contribution.base?.buildPrompt)
    expect(selected.buildSnapshot).toBe(contribution.base?.buildSnapshot)
    expect(selected.validateOutput).toBe(contribution.base?.validateOutput)
  })
})
