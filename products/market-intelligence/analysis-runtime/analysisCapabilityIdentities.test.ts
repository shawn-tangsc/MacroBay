import { describe, expect, it } from 'vitest'

import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import { assembleAnalysisCapabilityHooks } from '@platform/ai/analysis-run/run/hookRegistry'

describe('各能力分析身份与钩子装配', () => {
  it('生成的能力贡献恰好覆盖八个能力的分析身份', () => {
    expect(capabilityAnalysisHookContributions.map(identity =>
      `${identity.capabilityId}/${identity.analysisKind}/${identity.analysisId}`).sort()).toEqual([
      'derivatives/market/funding-rate',
      'derivatives/market/open-interest',
      'event-watch/market/macro-calendar',
      'funds-ledger/market/capital',
      'intelligence/news/news-sentiment',
      'macro-research/market/ust-rates',
      'market-open/market/session-open',
      'market-watch/market/market-state',
      'sentiment/market/fear-greed'
    ])
  })

  it('四方法交齐后直接装配成完整钩子，槽位随身份合并', () => {
    const hooks = assembleAnalysisCapabilityHooks(capabilityAnalysisHookContributions)
    expect(hooks).toHaveLength(capabilityAnalysisHookContributions.length)
    for (const hook of hooks) {
      expect(typeof hook.matchTrigger).toBe('function')
      expect(typeof hook.buildPrompt).toBe('function')
      expect(typeof hook.buildSnapshot).toBe('function')
      expect(typeof hook.validateOutput).toBe('function')
    }
    const marketWatch = hooks.find(hook => hook.capabilityId === 'market-watch')!
    expect(marketWatch.triggerKeys?.map(item => item.prefix)).toEqual([
      'signal.market-state.',
      'market-state.weekly.'
    ])
    expect(marketWatch.profiles?.map(item => item.id)).toEqual(['market-state', 'market-state-weekly'])
  })

  it('缺方法或同身份重复的贡献装配 fail-closed', () => {
    const complete = {
      capabilityId: 'demo', analysisKind: 'market', analysisId: 'base',
      slots: {}, base: { matchTrigger: () => undefined }
    }
    expect(() => assembleAnalysisCapabilityHooks([complete])).toThrow(/analysis-hook-base-incomplete/u)
    const full = capabilityAnalysisHookContributions[0]!
    expect(() => assembleAnalysisCapabilityHooks([full, { ...full }])).toThrow(/analysis-hook-contribution-duplicate/u)
  })
})
