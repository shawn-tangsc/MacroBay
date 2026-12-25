import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHooks,
  AnalysisCapabilityHookSlots,
  AnalysisDecisionContext,
  AnalysisRunContext,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots, selectAnalysisCapabilityHookBase } from '@platform/ai/analysis-run/run/hookRegistry'
import { analysisValidationRules } from '@platform/ai/analysis-run/validation/rules'

import { INTELLIGENCE_MONKEY_AGENT_ID } from '../agents/roles'
import { intelligenceAnalysisVocabulary } from './analysisVocabulary'
import {
  INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
  INTELLIGENCE_NEWS_PROFILE_ID,
  INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX,
  decideNewsSentimentRun,
  intelligenceAnalysisHookContributions,
  type NewsSentimentDecisionContext
} from './hooks'
import {
  newsSentimentEscalationTriggerKey,
  newsSentimentTriggerKey,
  newsSentimentTriggerPolicy
} from '../news-sentiment/newsSentimentTriggerPolicy'

const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'intelligence',
  analysisKind: 'news',
  analysisId: 'news-sentiment',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'news-analysis-v6', outputSchemaVersion: 1, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'news-sentiment',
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

const runContext = (triggerKey = 'signal.news-sentiment.strong-story', moduleId: string | null = 'news-sentiment'): AnalysisRunContext => ({
  run: { id: 'run-1', analysisKind: 'news', moduleId, triggerKey } as never,
  now: '2026-01-01T00:00:00.000Z',
  timeZone: 'UTC'
})

const marketOutput = (patch: Record<string, unknown> = {}) => ({
  knownFacts: [],
  transmissionHypotheses: [],
  marketReaction: [],
  supportingEvidence: [],
  counterEvidence: [],
  directions: [],
  nextCatalysts: [],
  ...patch
})

const newsFact = (itemId: string) => ({
  factId: `triggered-news:${itemId}`,
  metric: 'news-sentiment',
  evidenceRefId: itemId
})

const validateContext = (input: Readonly<{
  output: unknown
  facts?: readonly unknown[]
  trigger?: Readonly<{ source: string; itemId: string; factId: string; evidenceRefId: string }>
  triggerKey?: string
  moduleId?: string | null
}>): AnalysisValidateContext => ({
  ...runContext(input.triggerKey, input.moduleId === undefined ? 'news-sentiment' : input.moduleId),
  snapshot: {
    facts: input.facts ?? [],
    ...(input.trigger === undefined ? {} : { trigger: input.trigger })
  } as never,
  output: input.output
})

describe('intelligence analysis hook contribution', () => {
  it('身份是 intelligence / news / news-sentiment，只传一个贡献', () => {
    expect(intelligenceAnalysisHookContributions).toHaveLength(1)
    expect(intelligenceAnalysisHookContributions[0]).toMatchObject({
      capabilityId: 'intelligence',
      analysisKind: 'news',
      analysisId: 'news-sentiment'
    })
  })

  it('新闻信号与手动按条解读都按触发键声明解析，未知键不归它', () => {
    const contribution = intelligenceAnalysisHookContributions[0]!
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))

    expect(registry.triggerOriginOf({ triggerKey: 'signal.news-sentiment.strong-story' }))
      .toMatchObject({
        category: 'keySentiment',
        matchedPrefix: INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX,
        moduleId: 'news-sentiment',
        declaredBy: { capabilityId: 'intelligence', analysisId: 'news-sentiment' }
      })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.news-sentiment.body-missing' }))
      .toMatchObject({ category: 'keySentiment', matchedPrefix: INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX })
    expect(registry.triggerOriginOf({ triggerKey: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY }))
      .toMatchObject({
        category: 'readerRerun',
        matchedPrefix: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY,
        moduleId: 'news-sentiment'
      })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.capital.stablecoin-flow' })).toBeUndefined()
  })

  it('可读名/缺口/读数指标都来自本包词表，档位/对话/署名接新闻档与申猴', async () => {
    const contribution = intelligenceAnalysisHookContributions[0]!
    const slots: AnalysisCapabilityHookSlots = contribution.slots
    const readable = await slots.readableNames?.(runContext())
    expect(readable?.metric?.['news-sentiment']?.['zh-CN'])
      .toBe(intelligenceAnalysisVocabulary.metric['news-sentiment'])
    expect(readable?.caveat?.['news-sentiment-unavailable']?.['zh-CN'])
      .toBe(intelligenceAnalysisVocabulary.caveat['news-sentiment-unavailable'])

    const caveats = await slots.caveats?.(runContext())
    expect(caveats?.map(item => item.code)).toEqual(Object.keys(intelligenceAnalysisVocabulary.caveat))
    const metrics = await slots.contextMetrics?.(runContext())
    expect(metrics?.map(item => item.code)).toEqual(Object.keys(intelligenceAnalysisVocabulary.metric))
    expect(metrics?.every(item => item.factIds.length === 1 && item.factIds[0] === item.code)).toBe(true)

    expect(slots.profiles).toEqual([
      {
        id: INTELLIGENCE_NEWS_PROFILE_ID,
        triggerKeys: [INTELLIGENCE_NEWS_SIGNAL_TRIGGER_PREFIX, INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY],
        moduleIds: ['news-sentiment'],
        promptVersion: 'news-analysis-v6',
        skillVersion: 'news-analysis-v1'
      }
    ])
    expect(slots.dialogue?.profiles).toEqual([INTELLIGENCE_NEWS_PROFILE_ID])
    expect(slots.agentRole?.(runContext())).toMatchObject({
      agentId: INTELLIGENCE_MONKEY_AGENT_ID,
      roleKey: 'news-sentiment'
    })
  })

  it('contentChecks：触发那条新闻没被引用时报规则，引用了就不报；没有锚点记具名不适用', () => {
    const slots: AnalysisCapabilityHookSlots = intelligenceAnalysisHookContributions[0]!.slots
    const trigger = {
      source: 'intelligence-item', itemId: 'news-1',
      factId: 'triggered-news:news-1', evidenceRefId: 'news-1'
    }
    const missing = slots.contentChecks?.(validateContext({
      output: marketOutput(),
      facts: [newsFact('news-1')],
      trigger
    }))
    expect(missing).toEqual(expect.arrayContaining([
      expect.objectContaining({
        rule: analysisValidationRules.newsSentimentTriggerFact,
        detail: 'news-item:news-1'
      }),
      expect.objectContaining({ rule: analysisValidationRules.sentimentNotWeighed })
    ]))

    const cited = slots.contentChecks?.(validateContext({
      output: marketOutput({ supportingEvidence: [{ evidenceRefId: 'news-1' }] }),
      facts: [newsFact('news-1')],
      trigger
    }))
    expect(cited).toEqual([])

    const noAnchor = slots.contentChecks?.(validateContext({ output: marketOutput() }))
    expect(noAnchor).toEqual([
      expect.objectContaining({
        rule: analysisValidationRules.newsSentimentTriggerFact,
        notApplicable: [{
          rule: analysisValidationRules.newsSentimentTriggerFact,
          reasonCode: 'news-sentiment-anchor-not-provided'
        }]
      })
    ])
  })

  it('contentChecks 对非市场输出形状不误报；selfReview 没有新闻领域实现，明确留空', () => {
    const slots: AnalysisCapabilityHookSlots = intelligenceAnalysisHookContributions[0]!.slots
    expect(slots.contentChecks?.(validateContext({
      output: { what: {}, reading: {}, outlook: {}, gaps: [] }
    }))).toEqual([])
    expect(slots.selfReview).toBeUndefined()
  })

  it('decideRun 调本包新闻闸：通过 proceed、不过闸返原因码、装配缺失 fail-closed', () => {
    const now = '2026-12-20T12:00:00.000Z'
    const enabledAt = '2026-12-19T00:00:00.000Z'
    const freshPublishedAt = new Date(Date.parse(now) - 10 * 60_000).toISOString()
    const stalePublishedAt = new Date(Date.parse(now) - newsSentimentTriggerPolicy.freshnessWindowMs - 60_000).toISOString()
    const record = (publishedAt: string, engine: 'model' | 'rules' = 'model') => ({
      engine, storyKey: 'story-1', publishedAt, itemId: 'item-1'
    })
    const decision = (input: Readonly<{
      triggerKey?: string
      newsSentiment?: ReturnType<typeof record> | 'missing'
      escalation?: Readonly<{ itemId: string; publishedAt?: string; createdAt: string }>
      newsEnabledAt?: string
    }>) => decideNewsSentimentRun({
      run: { id: 'run-1', triggerKey: input.triggerKey ?? newsSentimentTriggerKey, moduleId: 'news-sentiment' },
      now,
      timeZone: 'UTC',
      match: { capabilityId: 'intelligence', analysisKind: 'news', analysisId: 'news-sentiment' },
      ...(input.newsSentiment === undefined ? {} : { newsSentiment: input.newsSentiment }),
      ...(input.escalation === undefined ? {} : { escalation: input.escalation }),
      ...(input.newsEnabledAt === undefined ? { newsEnabledAt: enabledAt } : { newsEnabledAt: input.newsEnabledAt })
    } as unknown as NewsSentimentDecisionContext)

    expect(decision({ newsSentiment: record(freshPublishedAt) })).toEqual({ kind: 'proceed' })
    expect(decision({ newsSentiment: record(stalePublishedAt) }))
      .toEqual({ kind: 'skip', reasonCode: 'sentiment-stale' })
    expect(decision({ newsSentiment: record(freshPublishedAt, 'rules') }))
      .toEqual({ kind: 'skip', reasonCode: 'sentiment-rules-engine' })
    expect(decision({ newsSentiment: 'missing' }))
      .toEqual({ kind: 'skip', reasonCode: 'sentiment-no-judgment' })
    expect(() => decision({})).toThrow('analysis-news-sentiment-unavailable')

    const escalation = (publishedAt: string, createdAt = now) => ({
      itemId: 'item-1', publishedAt, createdAt
    })
    expect(decision({
      triggerKey: newsSentimentEscalationTriggerKey,
      escalation: escalation(freshPublishedAt)
    })).toEqual({ kind: 'proceed' })
    expect(decision({
      triggerKey: newsSentimentEscalationTriggerKey,
      escalation: escalation(stalePublishedAt)
    })).toEqual({ kind: 'skip', reasonCode: 'sentiment-stale' })
    expect(() => decision({ triggerKey: newsSentimentEscalationTriggerKey }))
      .toThrow('analysis-news-escalation-unavailable')

    // 手动按条解读不走模块闸，原样放行。
    expect(decision({ triggerKey: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY })).toEqual({ kind: 'proceed' })
  })

  it('decideRun 挂到槽位上就是同一份判据', () => {
    const slots: AnalysisCapabilityHookSlots = intelligenceAnalysisHookContributions[0]!.slots
    expect(slots.decideRun).toBe(decideNewsSentimentRun)
    expect(slots.decideRun?.({
      run: { triggerKey: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY }
    } as unknown as AnalysisDecisionContext)).toEqual({ kind: 'proceed' })
  })

  it('运行期断言：base 经 AnalysisHookRegistry 合并后可用（四个方法替换兜底、槽位一并生效）', async () => {
    const contribution = intelligenceAnalysisHookContributions[0]!
    const fallback = baseHook()
    const selected = selectAnalysisCapabilityHookBase(fallback, contribution)
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots({ ...fallback, ...selected }, contribution))

    const resolved = registry.resolve({ triggerKey: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY, analysisKind: 'news' })
    expect(resolved?.hooks.capabilityId).toBe('intelligence')
    expect(resolved?.hooks.matchTrigger).toBe(contribution.base?.matchTrigger)
    expect(resolved?.hooks.buildPrompt).toBe(contribution.base?.buildPrompt)
    expect(resolved?.hooks.buildSnapshot).toBe(contribution.base?.buildSnapshot)
    expect(resolved?.hooks.buildWorkRecord).toBe(contribution.base?.buildWorkRecord)
    expect(resolved?.hooks.validateOutput).toBe(contribution.base?.validateOutput)
    expect(resolved?.hooks.decideRun).toBe(contribution.slots.decideRun)
    expect(resolved?.hooks.contentChecks).toBe(contribution.slots.contentChecks)

    expect(resolved?.hooks.matchTrigger({ triggerKey: INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY })).toMatchObject({
      capabilityId: 'intelligence',
      analysisKind: 'news',
      analysisId: INTELLIGENCE_NEWS_PROFILE_ID
    })
    const prompt = await resolved?.hooks.buildPrompt(runContext(INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY))
    expect(prompt?.profileId).toBe(INTELLIGENCE_NEWS_PROFILE_ID)
    await expect(resolved?.hooks.buildSnapshot(runContext(INTELLIGENCE_NEWS_MANUAL_TRIGGER_KEY)))
      .rejects.toThrow('analysis-read-runtime-unconfigured')
  })
})
