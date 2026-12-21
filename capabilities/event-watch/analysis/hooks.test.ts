import { describe, expect, it } from 'vitest'

import type {
  AnalysisCapabilityHooks,
  AnalysisValidateContext
} from '@platform/ai/analysis-run/contracts/hooks'
import { createAnalysisHookRegistry, mergeAnalysisHookSlots } from '@platform/ai/analysis-run/run/hookRegistry'
import { eventWatchAnalysisHookContributions } from './hooks'

/**
 * event-watch 的分析钩子槽位贡献：触发键、可读名/限制/指标、内容校验、档位、对话与署名。
 * 聚合生成物由 Agent 框架统一落，本用例直接核贡献对象本身与合并注册后的注册表行为。
 */
const baseHook = (): AnalysisCapabilityHooks => ({
  capabilityId: 'event-watch',
  analysisKind: 'market',
  analysisId: 'macro-calendar',
  matchTrigger: () => undefined,
  buildPrompt: async () => ({ promptVersion: 'v1', outputSchemaVersion: 3, sections: [] }),
  buildSnapshot: async () => ({
    id: 'snapshot-1',
    schemaVersion: 3,
    eventGroupId: 'group-1',
    asOf: '2026-01-01T00:00:00.000Z',
    dataCutoff: '2026-01-01T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'calendar-event',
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

const eventKey = 'US.CPI.RELEASE.2026-M08'
const ref = `macro-calendar:official:${eventKey}`
const facts = [
  { factId: 'actual-fact', metric: 'actual', evidenceRefId: ref },
  { factId: 'consensus-fact', metric: 'consensus', evidenceRefId: ref },
  { factId: 'previous-fact', metric: 'previous', evidenceRefId: ref }
]

const output = (input: Readonly<{ knownFactIds?: readonly string[]; reasoningRefs?: readonly string[] }>) => ({
  transmissionHypotheses: (input.reasoningRefs ?? []).map(refId => ({ evidenceRefIds: [refId] })),
  marketReaction: [],
  supportingEvidence: [],
  counterEvidence: [],
  directions: [],
  nextCatalysts: [],
  knownFacts: (input.knownFactIds ?? []).map(factId => ({ factId, evidenceRefIds: [ref] }))
})

const validateContext = (input: Readonly<{
  run?: Readonly<Record<string, unknown>>
  facts?: readonly Readonly<{ factId: string; metric: string; evidenceRefId: string | null }>[]
  output?: unknown
}>): AnalysisValidateContext => ({
  run: {
    moduleId: 'macro-calendar',
    triggerKey: 'signal.macro-calendar.release-initial',
    triggerEventKey: eventKey,
    ...input.run
  },
  snapshot: { facts: input.facts ?? facts },
  output: input.output,
  now: '2026-01-01T00:00:00.000Z',
  timeZone: 'UTC'
}) as unknown as AnalysisValidateContext

describe('event-watch analysis hook contribution', () => {
  it('身份是本能力的宏观日历档，槽位可直接合并进同身份基础钩子', () => {
    expect(eventWatchAnalysisHookContributions).toHaveLength(1)
    const contribution = eventWatchAnalysisHookContributions[0]!
    expect(contribution).toMatchObject({
      capabilityId: 'event-watch',
      analysisKind: 'market',
      analysisId: 'macro-calendar'
    })
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), contribution))
    expect(registry.definitions()).toHaveLength(1)
  })

  it('triggerKeys 可解析日历刷新与日历发布信号，最长前缀与类别/模块正确', () => {
    const registry = createAnalysisHookRegistry()
    registry.register(mergeAnalysisHookSlots(baseHook(), eventWatchAnalysisHookContributions[0]!))
    expect(registry.triggerOriginOf({ triggerKey: 'calendar.refresh' })).toMatchObject({
      category: 'macroRelease',
      matchedPrefix: 'calendar.refresh',
      moduleId: 'macro-calendar',
      declaredBy: { capabilityId: 'event-watch', analysisId: 'macro-calendar' }
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.macro-calendar.release-initial' })).toMatchObject({
      category: 'macroRelease',
      matchedPrefix: 'signal.macro-calendar.',
      moduleId: 'macro-calendar'
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.macro-calendar.release-review' })).toMatchObject({
      category: 'macroRelease',
      matchedPrefix: 'signal.macro-calendar.'
    })
    expect(registry.triggerOriginOf({ triggerKey: 'signal.market-state.sharp-move' })).toBeUndefined()
    expect(registry.triggerOriginOf({ triggerKey: 'manual.initial' })).toBeUndefined()
  })

  it('可读名、限制与日历事实指标来自本包词表与日历事实码', async () => {
    const slots = eventWatchAnalysisHookContributions[0]!.slots
    const readable = await slots.readableNames?.()
    expect(readable?.metric?.['actual']?.['zh-CN']).toBe('实际值')
    expect(readable?.eventName?.['cpi']?.['zh-CN']).toBe('消费者物价指数（CPI）')
    expect(readable?.lifecycleState?.['scheduled']?.['zh-CN']).toBe('待公布')
    expect(readable?.caveat?.['macro-calendar-unavailable']?.['zh-CN']).toBe('经济日历不可用')

    const caveatCodes = (await slots.caveats?.())?.map(item => item.code) ?? []
    expect(caveatCodes).toContain('macro-calendar-unavailable')
    expect(caveatCodes).toContain('tier1-absent-in-month')

    const metrics = (await slots.contextMetrics?.()) ?? []
    expect(metrics.map(item => item.code)).toEqual(expect.arrayContaining(['actual', 'consensus', 'previous', 'scheduled-at']))
    expect(metrics.find(item => item.code === 'actual')?.factIds).toEqual(['actual', 'reader-entered-actual'])
    expect(metrics.find(item => item.code === 'surprise')?.factIds).toEqual(['surprise', 'reader-entered-surprise'])
    expect(metrics.find(item => item.code === 'event-name')?.factIds).toEqual(['event-name'])
  })

  it('内容校验：缺引用/缺读数报规则与细节，没有预期记不适用，通过时无结果', () => {
    const slots = eventWatchAnalysisHookContributions[0]!.slots
    const missing = slots.contentChecks?.(validateContext({
      output: output({ reasoningRefs: [ref], knownFactIds: ['actual-fact', 'previous-fact'] })
    }))
    expect(missing).toEqual([{ rule: 'analysis-macro-release-missing-field', detail: 'missing:consensus' }])

    const notApplicable = slots.contentChecks?.(validateContext({
      facts: facts.filter(fact => fact.metric !== 'consensus'),
      output: output({ reasoningRefs: [ref] })
    }))
    expect(notApplicable).toEqual([{
      rule: 'analysis-macro-release-missing-field',
      notApplicable: [{ rule: 'analysis-macro-release-missing-field', reasonCode: 'macro-release-consensus-absent' }]
    }])

    const passed = slots.contentChecks?.(validateContext({
      output: output({ reasoningRefs: [ref], knownFactIds: ['actual-fact', 'consensus-fact', 'previous-fact'] })
    }))
    expect(passed).toEqual([])

    const otherLine = slots.contentChecks?.(validateContext({
      run: { moduleId: 'capital', triggerKey: 'signal.capital.x', triggerEventKey: null },
      output: output({})
    }))
    expect(otherLine).toEqual([])

    const badCatalyst = slots.contentChecks?.(validateContext({
      run: { moduleId: 'capital', triggerKey: 'signal.capital.x', triggerEventKey: null },
      output: {
        ...output({ reasoningRefs: [ref], knownFactIds: ['actual-fact', 'consensus-fact', 'previous-fact'] }),
        nextCatalysts: [{ statement: '盯下一场', evidenceRefIds: [ref], calendarEventKey: 'US.NOPE.2026-M08' }]
      }
    }))
    expect(badCatalyst).toEqual([{ rule: 'unknown-calendar-event' }])
  })

  it('档位、对话与署名指向 calendar-event 与丑牛 lead', async () => {
    const slots = eventWatchAnalysisHookContributions[0]!.slots
    expect(slots.profiles?.map(item => item.id)).toEqual(['calendar-event'])
    expect(slots.profiles?.[0]?.moduleIds).toEqual(['macro-calendar'])
    expect((slots.dialogue?.profiles ?? []).map(profile => typeof profile === 'string' ? profile : profile.id)).toEqual(['calendar-event'])
    expect(await slots.agentRole?.()).toMatchObject({
      agentId: 'zodiac-ox',
      roleKey: 'calendarBroadcast'
    })
  })
})
