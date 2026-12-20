import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHooks } from '@platform/ai/analysis-run/contracts/hooks'
import { mergeAnalysisCapabilityHookContributions } from '@platform/ai/analysis-run/run/hookRegistry'
import { capabilityAnalysisHookContributions } from '@capabilities/generated/capabilityAnalysisHooks'
import {
  ANALYSIS_CAPABILITY_IDENTITIES,
  analysisCapabilityIdentityOfTrigger
} from './analysisOrchestratorDeps'

const baseHook = (identity: (typeof ANALYSIS_CAPABILITY_IDENTITIES)[number]): AnalysisCapabilityHooks => ({
  capabilityId: identity.capabilityId,
  analysisKind: identity.analysisKind,
  analysisId: identity.analysisId,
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

describe('各能力分析 canonical 身份与钩子聚合', () => {
  it('表里恰好覆盖八个能力的分析身份', () => {
    expect(ANALYSIS_CAPABILITY_IDENTITIES.map(identity =>
      `${identity.capabilityId}/${identity.analysisKind}/${identity.analysisId}`).sort()).toEqual([
      'derivatives/market/funding-rate',
      'derivatives/market/open-interest',
      'event-watch/market/macro-calendar',
      'funds-ledger/market/capital',
      'intelligence/market/news-sentiment',
      'intelligence/news/news-sentiment',
      'macro-research/market/ust-rates',
      'market-open/market/session-open',
      'market-watch/market/market-state',
      'sentiment/market/fear-greed'
    ])
  })

  it('触发键与模块身份解析到 canonical 身份', () => {
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'signal.market-state.sharp-move', moduleId: 'market-state' }))
      .toMatchObject({ capabilityId: 'market-watch', analysisKind: 'market', analysisId: 'market-state' })
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'schedule.asia.open' }))
      .toMatchObject({ capabilityId: 'market-open', analysisKind: 'market', analysisId: 'session-open' })
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'calendar.refresh' }))
      .toMatchObject({ capabilityId: 'event-watch', analysisKind: 'market', analysisId: 'macro-calendar' })
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'signal.news-sentiment.strong-story', moduleId: 'news-sentiment' }))
      .toMatchObject({ capabilityId: 'intelligence', analysisKind: 'market', analysisId: 'news-sentiment' })
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'news.manual', analysisKind: 'news' }))
      .toMatchObject({ capabilityId: 'intelligence', analysisKind: 'news', analysisId: 'news-sentiment' })
    expect(analysisCapabilityIdentityOfTrigger({ triggerKey: 'unknown.key' })).toBeUndefined()
  })

  it('生成的能力贡献全部有 canonical 身份，market-watch 槽位并入基础钩子', () => {
    const base = ANALYSIS_CAPABILITY_IDENTITIES.map(baseHook)
    const merged = mergeAnalysisCapabilityHookContributions(base, capabilityAnalysisHookContributions)
    expect(merged).toHaveLength(base.length)
    const marketWatch = merged.find(hook => hook.capabilityId === 'market-watch')!
    expect(marketWatch.triggerKeys?.map(item => item.prefix)).toEqual([
      'signal.market-state.',
      'market-state.weekly.'
    ])
    expect(marketWatch.profiles?.map(item => item.id)).toEqual(['market-state', 'market-state-weekly'])
  })

  it('指向未知身份的贡献 fail-closed', () => {
    const base = ANALYSIS_CAPABILITY_IDENTITIES.map(baseHook)
    expect(() => mergeAnalysisCapabilityHookContributions(base, [{
      capabilityId: 'unknown',
      analysisKind: 'market',
      analysisId: 'x',
      slots: {}
    }])).toThrow(/analysis-hook-contribution-unknown-identity/u)
  })
})
