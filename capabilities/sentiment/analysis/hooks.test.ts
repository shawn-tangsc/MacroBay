import { describe, expect, it } from 'vitest'

import type { AnalysisCapabilityHookContribution, AnalysisCapabilityHooks } from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'

import { SENTIMENT_TIGER_AGENT_ID } from '../agents/roles'
import { sentimentAnalysisVocabulary } from './analysisVocabulary'
import { fearGreedProfile } from './fearGreedProfile'
import { FEAR_GREED_SIGNAL_TRIGGER_PREFIX, sentimentAnalysisHookContributions } from './hooks'

const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'sentiment',
  analysisKind: 'market',
  analysisId: 'fear-greed',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'fear-greed',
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

describe('sentiment analysis hook contribution', () => {
  it('身份是 sentiment / market / fear-greed，只传一个贡献', () => {
    expect(sentimentAnalysisHookContributions).toHaveLength(1)
    expect(sentimentAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'sentiment',
      analysisKind: 'market',
      analysisId: 'fear-greed'
    })
  })

  it('恐贪与偏斜的触发键都按同一个前缀解析到 fearGreed / fear-greed', () => {
    const contribution = sentimentAnalysisHookContributions[0]!
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))

    expect(registry.triggerOriginOf({ triggerKey: 'signal.fear-greed.fear-greed-index-move' }))
      .toMatchObject({
        category: 'fearGreed',
        matchedPrefix: FEAR_GREED_SIGNAL_TRIGGER_PREFIX,
        moduleId: 'fear-greed',
        declaredBy: { capabilityId: 'sentiment', analysisId: 'fear-greed' }
      })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.fear-greed.skew-move' }))
      .toMatchObject({ category: 'fearGreed', matchedPrefix: 'signal.fear-greed.', moduleId: 'fear-greed' })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.other.x' })).toBeUndefined()
  })

  it('可读名/缺口/读数都来自本包词表，档位/对话/署名接 fearGreedProfile 与寅虎', async () => {
    const contribution = sentimentAnalysisHookContributions[0]!
    const slots = contribution.slots
    const readable = await slots.readableNames?.()
    expect(readable?.metric?.['fear-greed-index']?.['zh-CN']).toBe(sentimentAnalysisVocabulary.metric['fear-greed-index'])
    expect(readable?.caveat?.['fear-greed-series-unavailable']?.['zh-CN'])
      .toBe(sentimentAnalysisVocabulary.caveat['fear-greed-series-unavailable'])
    expect(readable?.fearGreedBand?.['extreme-fear']?.['zh-CN']).toBe(sentimentAnalysisVocabulary.fearGreedBand['extreme-fear'])

    const caveats = await slots.caveats?.()
    expect(caveats?.map(item => item.code)).toEqual(Object.keys(sentimentAnalysisVocabulary.caveat))
    const metrics = await slots.contextMetrics?.()
    expect(metrics?.map(item => item.code)).toEqual(Object.keys(sentimentAnalysisVocabulary.metric))
    expect(metrics?.every(item => item.factIds.length === 1 && item.factIds[0] === item.code)).toBe(true)

    expect(slots.profiles).toEqual([
      { id: fearGreedProfile.id, triggerKeys: ['signal.fear-greed.'], moduleIds: ['fear-greed'] }
    ])
    expect(slots.dialogue?.profiles).toEqual([fearGreedProfile.id])
    expect(slots.agentRole?.()).toMatchObject({
      agentId: SENTIMENT_TIGER_AGENT_ID,
      roleKey: 'fear-greed'
    })
  })

  it('恐贪专属 contentChecks 仍留空（无领域规则）；selfReview 槽位已接上领域实现', () => {
    const contribution: AnalysisCapabilityHookContribution = sentimentAnalysisHookContributions[0]!
    expect(contribution.slots.contentChecks).toBeUndefined()
    expect(contribution.slots.selfReview).toBeTypeOf('function')
  })

  it('base 四项齐：matchTrigger/buildPrompt/buildSnapshot/validateOutput 都是函数', () => {
    const contribution: AnalysisCapabilityHookContribution = sentimentAnalysisHookContributions[0]!
    expect(contribution.base).toMatchObject({
      matchTrigger: expect.any(Function),
      buildPrompt: expect.any(Function),
      buildSnapshot: expect.any(Function),
      validateOutput: expect.any(Function)
    })
  })
})
