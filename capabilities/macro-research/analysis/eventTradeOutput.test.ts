import { describe, expect, it } from 'vitest'

import type { AnalysisRunContext, AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import { MARKET_ANALYSIS_ERROR_CODES, type AgentFact, type EvidenceSnapshot } from '@capabilities/briefing/browser'

import {
  EVENT_TRADE_EXTENSION_KEYS,
  EVENT_TRADE_SNAPSHOT_FACT_METRICS,
  eventTradeCallDefect,
  eventTradePlanDefect,
  eventTradeReviewDefect,
  eventTradeSystemRules,
  type EventTradeShapeContext
} from './eventTradeOutput'
import { eventTradeProfiles } from './eventTradeProfiles'
import {
  buildMacroResearchPrompt,
  matchMacroResearchTrigger,
  validateMacroResearchOutput
} from './macroBase'

const asOf = '2026-12-24T00:00:00.000Z'
const ev1 = 'mi-ev-1'

const factOf = (overrides: Partial<AgentFact>): AgentFact => ({
  factId: 'f-1',
  evidenceRefId: ev1,
  metric: 'event-trade-eligible-instrument',
  domain: 'macro',
  subject: 'btc',
  value: 'crypto-perp',
  unit: null,
  sourceId: 'source',
  sourceLabel: 'source',
  observedAt: '2026-12-23T21:30:00.000Z',
  asOf,
  freshness: 'fresh',
  confidence: 1,
  comparability: 'comparable',
  ...overrides
})

const facts: AgentFact[] = [
  factOf({ factId: 'f-actual', metric: 'macro-event-actual', subject: 'US.CPI', value: '2.9' }),
  factOf({ factId: 'f-above', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate, subject: 'above', value: 'high' }),
  factOf({ factId: 'f-inline', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate, subject: 'inline', value: 'mid' }),
  factOf({ factId: 'f-below', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.branchTemplate, subject: 'below', value: 'low' }),
  factOf({ factId: 'f-eligible-btc', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.eligibleInstrument, subject: 'btc', value: 'crypto-perp' }),
  factOf({ factId: 'f-level-btc', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.level, subject: 'btc:24h-high', value: 92400 }),
  factOf({ factId: 'f-reading', metric: EVENT_TRADE_SNAPSHOT_FACT_METRICS.reading, subject: 'macro-research:us-2y-yield:BTC' })
]

const shapeContext: EventTradeShapeContext = {
  kind: 'plan',
  branchTemplate: [
    { match: 'above', tone: 'high' },
    { match: 'inline', tone: 'mid' },
    { match: 'below', tone: 'low' }
  ],
  eligibleInstruments: ['btc'],
  levelRefsByInstrument: { btc: ['24h-high'] },
  availableReadings: ['macro-research:us-2y-yield:BTC']
}

const stop = { kind: 'price', instrument: 'btc', comparator: 'above', levelRef: '24h-high' } as const

const planCall = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  instrument: 'btc', action: 'sell', allocation: 'less', horizon: '60m', stop: [stop],
  ...overrides
})

const planBranch = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  id: 'above', match: 'above', label: '高于预期', condition: '≥ +0.2pp', tone: 'high',
  primary: false, base: false, probability: 30,
  calls: [{ instrument: 'btc', action: 'sell', allocation: 'less', horizon: '60m', stop: [stop] }],
  ...overrides
})

const validPlan = (): Record<string, unknown> => ({
  schemaVersion: 1,
  kind: 'plan',
  branches: [
    planBranch(),
    planBranch({ id: 'inline', match: 'inline', tone: 'mid', primary: true, probability: 45, calls: [] }),
    planBranch({ id: 'below', match: 'below', label: '低于预期', condition: '≤ −0.2pp', tone: 'low', probability: 25, calls: [{ instrument: 'btc', action: 'buy', allocation: 'normal', horizon: '60m', stop: [{ kind: 'reading-change', reading: 'macro-research:us-2y-yield:BTC', comparator: 'below', delta: -0.08 }] }] })
  ]
})

const callOf = (overrides: Readonly<Record<string, unknown>> = {}): Record<string, unknown> => ({
  instrument: 'btc', action: 'sell', allocation: 'less', horizon: '60m', stop: [stop],
  directionProbability: 63, directionProbabilityBasis: '依据：实际低于共识，价格在窗口内偏弱。',
  confidence: 'medium', confidenceBasis: '多源确认已到，缺事件前隐含波动。',
  basis: '通胀低于预期 → 风险资产走强 → 做空', evidenceRefIds: ['e1'],
  ...overrides
})

const validCall = (): Record<string, unknown> => ({
  schemaVersion: 1, kind: 'conclusion', verdict: 'act',
  calls: [callOf()],
  why: '事件窗口内风险资产反应偏弱。', evidenceRefIds: ['e1']
})

const validReview = (): Record<string, unknown> => ({
  schemaVersion: 1, kind: 'review', correctness: '依据对，命中。', lesson: '事件前隐含波动没数据。'
})

const baseOutput = (): Record<string, unknown> => ({
  conclusion: {
    summary: '这场发布会后风险资产偏弱。', change: '本次事件带来的变化。',
    causalChain: '发布值低于预期 → 实际利率回落 → 风险偏好回升 → 因此做多。',
    conditions: [], macro: null, evidenceStrength: null, dataGaps: []
  },
  knownFacts: [], transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
  scenarios: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['e1']
})

const snapshotOf = (): EvidenceSnapshot => ({
  id: 'mi-es-1', schemaVersion: 3, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf,
  snapshotHash: 'hash-1', profileId: 'market-analysis-v1', facts,
  missingDomains: [], caveats: [],
  evidenceRefs: [{ evidenceRefId: ev1 }],
  sourceHealth: [], createdAt: asOf, policyVersion: 'v1'
} as unknown as EvidenceSnapshot)

const runContext = (triggerKey: string): AnalysisRunContext => ({
  run: {
    id: 'mi-ar-1', analysisKind: 'market', triggerKey, moduleId: 'ust-rates',
    queuedAt: asOf, eventGroupId: 'mi-eg-1'
  } as never,
  now: asOf,
  timeZone: 'Asia/Shanghai',
  getLanguage: async () => 'zh-CN'
})

const validateContextOf = (triggerKey: string, output: unknown, settleContent?: boolean): AnalysisValidateContext => ({
  ...runContext(triggerKey),
  snapshot: snapshotOf(),
  output,
  ...(settleContent === undefined ? {} : { settleContent })
})

describe('event-trade plan shape', () => {
  it('accepts 2–4 branches covering the frozen template with probabilities summing to 100', () => {
    expect(eventTradePlanDefect(validPlan(), shapeContext)).toBeUndefined()
    const two = validPlan()
    ;(two.branches as unknown[]).splice(1, 1)
    ;((two.branches as Record<string, unknown>[])[0]!).primary = true
    ;((two.branches as Record<string, unknown>[])[1]!).probability = 70
    expect(eventTradePlanDefect(two, {
      ...shapeContext,
      branchTemplate: [{ match: 'above', tone: 'high' }, { match: 'below', tone: 'low' }]
    })).toBeUndefined()
  })

  it('rejects wrong branch count, match set, duplicate, tone, id and probability sum', () => {
    const one = validPlan()
    ;(one.branches as unknown[]).splice(1)
    expect(eventTradePlanDefect(one, shapeContext)).toBe('shape:event-trade.plan-branch-count')
    const wrongMatch = validPlan()
    ;((wrongMatch.branches as Record<string, unknown>[])[2]!).match = 'other'
    expect(eventTradePlanDefect(wrongMatch, shapeContext)).toBe('shape:event-trade.plan-branch-match')
    const duplicate = validPlan()
    ;((duplicate.branches as Record<string, unknown>[])[1]!).match = 'above'
    ;((duplicate.branches as Record<string, unknown>[])[1]!).id = 'above'
    expect(eventTradePlanDefect(duplicate, shapeContext)).toBe('shape:event-trade.plan-branch-duplicate')
    const wrongTone = validPlan()
    ;((wrongTone.branches as Record<string, unknown>[])[0]!).tone = 'low'
    expect(eventTradePlanDefect(wrongTone, shapeContext)).toBe('shape:event-trade.plan-branch-tone')
    const wrongId = validPlan()
    ;((wrongId.branches as Record<string, unknown>[])[0]!).id = 'not-above'
    expect(eventTradePlanDefect(wrongId, shapeContext)).toBe('shape:event-trade.plan-branch-id')
    const sum = validPlan()
    ;((sum.branches as Record<string, unknown>[])[0]!).probability = 10
    expect(eventTradePlanDefect(sum, shapeContext)).toBe('shape:event-trade.plan-probability-sum')
  })

  it('rejects two highlighted branches, no-op with allocation/stop, and non-eligible instruments', () => {
    const two = validPlan()
    ;((two.branches as Record<string, unknown>[])[0]!).primary = true
    expect(eventTradePlanDefect(two, shapeContext)).toBe('shape:event-trade.plan-branch-highlight')
    const noOp = validPlan()
    ;((noOp.branches as Record<string, unknown>[])[1]!).calls = [{ instrument: 'btc', action: 'no-op', allocation: 'less', horizon: null, stop: [] }]
    expect(eventTradePlanDefect(noOp, shapeContext)).toBe('shape:event-trade.plan-call-no-op')
    const outside = validPlan()
    ;((outside.branches as Record<string, unknown>[])[0]!).calls = [planCall({ instrument: 'eth' })]
    expect(eventTradePlanDefect(outside, shapeContext)).toBe('shape:event-trade.plan-call-instrument')
  })

  it('rejects levelRef/readings not offered by the frozen snapshot and missing branch template', () => {
    const badLevel = validPlan()
    ;((badLevel.branches as Record<string, unknown>[])[0]!).calls = [planCall({ stop: [{ ...stop, levelRef: '7d-high' }] })]
    expect(eventTradePlanDefect(badLevel, shapeContext)).toBe('shape:event-trade.plan-call-stop')
    const badReading = validPlan()
    ;((badReading.branches as Record<string, unknown>[])[2]!).calls = [planCall({ action: 'buy', stop: [{ kind: 'reading-level', reading: 'macro-research:us-10y-yield:BTC', comparator: 'above', level: 4.5 }] })]
    expect(eventTradePlanDefect(badReading, shapeContext)).toBe('shape:event-trade.plan-call-stop')
    expect(eventTradePlanDefect(validPlan(), { ...shapeContext, branchTemplate: [] }))
      .toBe('shape:event-trade.branch-template-missing')
  })
})

describe('event-trade call shape', () => {
  it('accepts act/wait/pass with the required per-call probability and basis fields', () => {
    expect(eventTradeCallDefect(validCall(), { ...shapeContext, kind: 'conclusion' })).toBeUndefined()
    const wait = validCall()
    wait.verdict = 'wait'
    wait.waitFor = [{ kind: 'reading-level', reading: 'macro-research:us-2y-yield:BTC', comparator: 'below', level: 4.2 }]
    expect(eventTradeCallDefect(wait, { ...shapeContext, kind: 'conclusion' })).toBeUndefined()
    const pass: Record<string, unknown> = { ...validCall(), verdict: 'pass' }
    delete pass.calls
    expect(eventTradeCallDefect(pass, { ...shapeContext, kind: 'conclusion' })).toBeUndefined()
  })

  it('rejects missing/out-of-range directionProbability, confidence, basis, evidence refs and marketImplied', () => {
    const ctx = { ...shapeContext, kind: 'conclusion' as const }
    const missingProb = validCall()
    delete ((missingProb.calls as Record<string, unknown>[])[0]!).directionProbability
    expect(eventTradeCallDefect(missingProb, ctx)).toBe('shape:event-trade.call-fields')
    expect(eventTradeCallDefect(validCall(), ctx)).toBeUndefined()
    const outOfRange = validCall()
    ;((outOfRange.calls as Record<string, unknown>[])[0]!).directionProbability = 101
    expect(eventTradeCallDefect(outOfRange, ctx)).toBe('shape:event-trade.call-direction-probability')
    const zeroToOne = validCall()
    ;((zeroToOne.calls as Record<string, unknown>[])[0]!).directionProbability = 0.63
    expect(eventTradeCallDefect(zeroToOne, ctx)).toBe('shape:event-trade.call-direction-probability')
    const missingBasis = validCall()
    ;((missingBasis.calls as Record<string, unknown>[])[0]!).directionProbabilityBasis = ' '
    expect(eventTradeCallDefect(missingBasis, ctx)).toBe('shape:event-trade.call-direction-probability-basis')
    const badConfidence = validCall()
    ;((badConfidence.calls as Record<string, unknown>[])[0]!).confidence = 'none'
    expect(eventTradeCallDefect(badConfidence, ctx)).toBe('shape:event-trade.call-confidence')
    const noRefs = validCall()
    ;((noRefs.calls as Record<string, unknown>[])[0]!).evidenceRefIds = []
    expect(eventTradeCallDefect(noRefs, ctx)).toBe('shape:event-trade.call-evidence-refs')
    const withMarketImplied = { ...validCall(), marketImplied: { state: 'none' } }
    expect(eventTradeCallDefect(withMarketImplied, ctx)).toBe('shape:event-trade.call-contract-fields')
  })

  it('rejects wait without waitFor, pass with calls, and non-eligible instruments', () => {
    const ctx = { ...shapeContext, kind: 'conclusion' as const }
    const wait = validCall()
    wait.verdict = 'wait'
    expect(eventTradeCallDefect(wait, ctx)).toBe('shape:event-trade.call-wait-for')
    const waitEmpty = validCall()
    waitEmpty.verdict = 'wait'
    waitEmpty.waitFor = []
    expect(eventTradeCallDefect(waitEmpty, ctx)).toBe('shape:event-trade.call-wait-for')
    const pass = validCall()
    pass.verdict = 'pass'
    expect(eventTradeCallDefect(pass, ctx)).toBe('shape:event-trade.call-pass-calls')
    const passEmptyCalls = { ...validCall(), verdict: 'pass', calls: [] }
    expect(eventTradeCallDefect(passEmptyCalls, ctx)).toBe('shape:event-trade.call-pass-calls')
    const passWaitFor: Record<string, unknown> = { ...validCall(), verdict: 'pass' }
    delete passWaitFor.calls
    passWaitFor.waitFor = []
    expect(eventTradeCallDefect(passWaitFor, ctx)).toBe('shape:event-trade.call-pass-wait-for')
    const actWithWaitFor = { ...validCall(), waitFor: [{ kind: 'reading-level', reading: 'macro-research:us-2y-yield:BTC', comparator: 'below', level: 4.2 }] }
    expect(eventTradeCallDefect(actWithWaitFor, ctx)).toBe('shape:event-trade.call-wait-for-unexpected')
    const outside = validCall()
    ;((outside.calls as Record<string, unknown>[])[0]!).instrument = 'eth'
    expect(eventTradeCallDefect(outside, ctx)).toBe('shape:event-trade.call-instrument')
  })
})

describe('event-trade review shape', () => {
  it('requires both review sentences and nothing else', () => {
    expect(eventTradeReviewDefect(validReview())).toBeUndefined()
    expect(eventTradeReviewDefect({ ...validReview(), lesson: '' })).toBe('shape:event-trade.review-text')
    expect(eventTradeReviewDefect({ ...validReview(), result: 'hit' })).toBe('shape:event-trade.review-fields')
  })
})

describe('event-trade prompts and trigger routing', () => {
  it('routes the three event-trade keys to their own profiles and leaves the old trigger alone', () => {
    expect(matchMacroResearchTrigger({ triggerKey: 'event-trade.plan' })).toMatchObject({ profileId: 'event-trade-plan' })
    expect(matchMacroResearchTrigger({ triggerKey: 'event-trade.conclusion' })).toMatchObject({ profileId: 'event-trade-call' })
    expect(matchMacroResearchTrigger({ triggerKey: 'event-trade.expiry-review' })).toMatchObject({ profileId: 'event-trade-review' })
    expect(matchMacroResearchTrigger({ triggerKey: 'signal.ust-rates.curve-shift' })).toMatchObject({ profileId: 'ust-rates' })
    expect(matchMacroResearchTrigger({ triggerKey: 'event-trade.unknown' })).toBeUndefined()
  })

  it('builds a prompt with the extension key and per-profile rules', async () => {
    const plan = await buildMacroResearchPrompt(runContext('event-trade.plan'))
    expect(plan.profileId).toBe('event-trade-plan')
    expect(plan.promptVersion).toBe('event-trade-plan@3')
    expect(plan.outputSchemaVersion).toBe(3)
    const planRules = (plan.systemRules ?? []).join('\n')
    expect(planRules).toContain(EVENT_TRADE_EXTENSION_KEYS.plan)
    expect(planRules).toContain('probability')
    expect(planRules).toContain('primary')
    expect(planRules).toContain('不猜公布值')
    expect(planRules).toContain('突发高影响事件没有预案')
    expect(planRules).toContain('持续刷新')
    expect(planRules).not.toContain('只用于日程发布前 6 小时')
    const call = await buildMacroResearchPrompt(runContext('event-trade.conclusion'))
    expect(call.profileId).toBe('event-trade-call')
    expect(call.promptVersion).toBe('event-trade-call@2')
    const callRules = (call.systemRules ?? []).join('\n')
    expect(callRules).toContain(EVENT_TRADE_EXTENSION_KEYS.conclusion)
    expect(callRules).toContain('directionProbability')
    expect(callRules).toContain('marketImplied')
    for (const question of ['新信息是什么', '传导到谁', '市场已经定价了多少', '去还是留', '什么情况下判断会被推翻']) {
      expect(callRules, `结论档 prompt 缺五问之一：${question}`).toContain(question)
    }
    expect(callRules).toContain('whatWouldChangeIt')
    expect(callRules).toContain('判断要做、执行不了')
    expect(callRules).toContain('pass` 不写 `calls')
    const review = await buildMacroResearchPrompt(runContext('event-trade.expiry-review'))
    expect(review.profileId).toBe('event-trade-review')
    const reviewRules = (review.systemRules ?? []).join('\n')
    expect(reviewRules).toContain('correctness')
    expect(reviewRules).toContain('lesson')
    expect(eventTradeProfiles.map(profile => profile.id)).toEqual(['event-trade-plan', 'event-trade-call', 'event-trade-review'])
  })

  it('keeps behaviour constraints in prompt only and does not name any internal tool', () => {
    for (const profile of eventTradeProfiles) {
      const text = eventTradeSystemRules(profile).join('\n')
      expect(text).not.toContain('TODO')
      expect(text).toContain('evidenceRefIds')
    }
  })

  it('结构日复盘只写相位窗口复盘、固定 pass 且不产生买卖动作', () => {
    const callProfile = eventTradeProfiles.find(profile => profile.kind === 'conclusion')!
    const rules = eventTradeSystemRules(callProfile, { structure: true }).join('\n')
    expect(rules).toContain('结构日')
    expect(rules).toContain('相位复盘档')
    expect(rules).toContain('verdict 固定写 pass')
    expect(rules).toContain('不写 calls')
    expect(rules).not.toContain('去还是留')
  })
})

describe('event-trade validation through validateMacroResearchOutput', () => {
  it('accepts each profile output and resolves evidence handles to real ids', async () => {
    const plan = await validateMacroResearchOutput(validateContextOf('event-trade.plan', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.plan]: validPlan() }))
    expect(plan.ok).toBe(true)
    const call = await validateMacroResearchOutput(validateContextOf('event-trade.conclusion', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.conclusion]: validCall() }))
    expect(call.ok).toBe(true)
    if (call.ok) {
      const resolved = (call.output as Record<string, unknown>)[EVENT_TRADE_EXTENSION_KEYS.conclusion] as { calls: Array<{ evidenceRefIds: string[] }>; evidenceRefIds: string[] }
      expect(resolved.evidenceRefIds).toEqual([ev1])
      expect(resolved.calls[0]!.evidenceRefIds).toEqual([ev1])
    }
    const review = await validateMacroResearchOutput(validateContextOf('event-trade.expiry-review', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.review]: validReview() }))
    expect(review.ok).toBe(true)
  })

  it('fails shape when the extension is missing or invalid', async () => {
    const missing = await validateMacroResearchOutput(validateContextOf('event-trade.plan', baseOutput()))
    expect(missing).toMatchObject({ ok: false, errorCode: MARKET_ANALYSIS_ERROR_CODES.invalidOutputSchema })
    const invalidPlan = validPlan()
    ;((invalidPlan.branches as Record<string, unknown>[])[0]!).probability = 999
    const bad = await validateMacroResearchOutput(validateContextOf('event-trade.plan', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.plan]: invalidPlan }))
    expect(bad).toMatchObject({ ok: false, rule: 'shape:event-trade.plan-branch-probability' })
  })

  it('treats unknown extension evidence refs as a content rule: ask once, then publish with a note', async () => {
    const call = validCall()
    ;((call.calls as Record<string, unknown>[])[0]!).evidenceRefIds = ['e9']
    const first = await validateMacroResearchOutput(validateContextOf('event-trade.conclusion', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.conclusion]: call }))
    expect(first).toMatchObject({ ok: false, rule: 'unknown-reference' })
    const settled = await validateMacroResearchOutput(validateContextOf('event-trade.conclusion', { ...baseOutput(), [EVENT_TRADE_EXTENSION_KEYS.conclusion]: call }, true))
    expect(settled.ok).toBe(true)
    if (settled.ok) expect(settled.contentNotes?.[0]?.rule).toBe('unknown-reference')
  })
})
