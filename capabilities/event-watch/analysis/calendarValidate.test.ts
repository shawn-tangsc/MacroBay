import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { AnalysisValidateContext } from '@platform/ai/analysis-run/contracts/hooks'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { validateCalendarEventOutput, calendarSelfReview } from './calendarValidate'

const asOf = '2026-11-14T00:00:00.000Z'
const eventKey = 'US.CPI.RELEASE.2026-M08'
const calendarRef = `macro-calendar:macro-calendar-bls:${eventKey}`

function run(overrides: Partial<AnalysisRun> = {}): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'macro-calendar', authorBotId: null,
    triggerEventKey: eventKey, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.macro-calendar.release-initial', idempotencyKey: 'idem',
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'v1',
    promptVersion: '08-macro-calendar@1', skillVersion: 'calendar-broadcast-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: asOf, startedAt: null, completedAt: null, ...overrides
  }
}

function snapshot(): EvidenceSnapshot {
  const fact = (metric: string, factId: string) => ({
    factId, domain: 'macro' as const, subject: 'economic-indicator', metric, value: '3.2', unit: null,
    sourceId: 'macro-calendar-bls', sourceLabel: 'macro-calendar-bls', observedAt: asOf, asOf,
    freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: calendarRef
  })
  return {
    id: 'mi-es-1', schemaVersion: 3, eventGroupId: 'mi-eg-1', asOf, dataCutoff: asOf,
    snapshotHash: 'hash-1', profileId: 'crypto-market-analysis-v1',
    facts: [fact('actual', 'mi-fact-actual'), fact('consensus', 'mi-fact-consensus'), fact('previous', 'mi-fact-previous')],
    missingDomains: ['capital', 'cross-asset', 'funding', 'sentiment'], caveats: [],
    evidenceRefs: [{ evidenceRefId: calendarRef, sourceId: 'macro-calendar-bls', sourceLabel: 'macro-calendar-bls', itemId: eventKey, occurredAt: asOf, publishedAt: null, detectedAt: asOf, computedAt: asOf, visibleAt: asOf, excerptHash: 'h' }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function output(overrides: Record<string, unknown> = {}) {
  return {
    conclusion: {
      direction: 'bullish', summary: '核心 CPI 超预期，风险偏好回升。', change: '市场预期 3.1，实际 3.2。',
      causalChain: '通胀高于预期 → 利率预期上行 → 美元走强。', conditions: ['数据维持。'],
      macro: '美元走强。', evidenceStrength: '发布读数一致。', dataGaps: []
    },
    knownFacts: [
      { factId: 'mi-fact-actual', statement: '实际值 3.2。', evidenceRefIds: [calendarRef] },
      { factId: 'mi-fact-consensus', statement: '预期值 3.1。', evidenceRefIds: [calendarRef] },
      { factId: 'mi-fact-previous', statement: '前值 3.0。', evidenceRefIds: [calendarRef] }
    ],
    transmissionHypotheses: [{ statement: '利率预期带动美元。', evidenceRefIds: [calendarRef] }],
    marketReaction: [],
    supportingEvidence: [{ statement: '发布事实。', evidenceRefId: calendarRef }],
    counterEvidence: [{ statement: '单次读数不代表趋势。', evidenceRefId: calendarRef }],
    scenarios: [{
      asset: 'BTC', horizon: '0-15m', baseCase: '维持观察。', conditions: ['后续数据可比。'],
      invalidation: { kind: 'fact', factId: 'mi-fact-actual', relation: 'below', statement: '实际值被修正。' },
      status: 'pending'
    }],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '通胀读数支持。', confidence: 'medium', evidenceRefIds: [calendarRef] },
      { horizon: 'medium', direction: 'range', rationale: '中期缺少方向。', confidence: 'low', evidenceRefIds: [calendarRef] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: [calendarRef] }
    ],
    nextCatalysts: [{ statement: '关注下一次发布。', evidenceRefIds: [calendarRef], calendarEventKey: eventKey }],
    dataCaveats: ['相关性不代表因果关系。'],
    evidenceRefs: [calendarRef],
    ...overrides
  }
}

function context(value: unknown, overrides: Readonly<{ run?: Partial<AnalysisRun> }> = {}): AnalysisValidateContext {
  return {
    run: run(overrides.run),
    snapshot: snapshot(),
    output: value,
    now: asOf,
    timeZone: 'UTC',
    getLanguage: async () => 'zh-CN'
  }
}

describe('validateCalendarEventOutput（平台校验骨架 + 日历领域规则）', () => {
  it('接受一份引用发布事实、三条读数齐备、催化剂命中日历事件的输出', async () => {
    await expect(validateCalendarEventOutput(context(output()))).resolves.toMatchObject({ ok: true })
  })

  it('发布读数缺一条：点名缺的读数（内容规则，不判发布闸门）', async () => {
    const missingConsensus = output()
    missingConsensus.knownFacts = missingConsensus.knownFacts.filter(claim => claim.factId !== 'mi-fact-consensus')
    const verdict = await validateCalendarEventOutput(context(missingConsensus))
    expect(verdict).toMatchObject({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'analysis-macro-release-missing-field' })
    expect(verdict.ok ? undefined : verdict.detail).toContain('missing:consensus')
  })

  it('没引用这场发布：点名缺引用', async () => {
    const outputWithoutCitation = output()
    outputWithoutCitation.evidenceRefs = ['query:other:2026-11-14T00:00:00.000Z:1']
    outputWithoutCitation.knownFacts = []
    outputWithoutCitation.supportingEvidence = []
    outputWithoutCitation.counterEvidence = []
    outputWithoutCitation.transmissionHypotheses = []
    outputWithoutCitation.directions = outputWithoutCitation.directions.map(direction => ({ ...direction, evidenceRefIds: ['query:other:2026-11-14T00:00:00.000Z:1'] }))
    outputWithoutCitation.nextCatalysts = []
    const verdict = await validateCalendarEventOutput(context(outputWithoutCitation))
    expect(verdict).toMatchObject({ ok: false, errorCode: 'analysis-missing-evidence' })
  })

  it('催化剂指向快照里不存在的日历事件：unknown-calendar-event', async () => {
    const badCatalyst = output({
      nextCatalysts: [{ statement: '关注另一场。', evidenceRefIds: [calendarRef], calendarEventKey: 'US.CPI.RELEASE.2026-M09' }]
    })
    await expect(validateCalendarEventOutput(context(badCatalyst))).resolves.toMatchObject({
      ok: false, errorCode: 'analysis-missing-evidence', rule: 'unknown-calendar-event'
    })
  })

  it('平台骨架：非 JSON、缺顶层键、档位外方向与越权行文按产品同一口径拒收', async () => {
    await expect(validateCalendarEventOutput(context('not json'))).resolves.toMatchObject({
      ok: false, errorCode: 'analysis-invalid-output-schema'
    })
    const missingSection = output()
    delete (missingSection as Record<string, unknown>).counterEvidence
    await expect(validateCalendarEventOutput(context(missingSection))).resolves.toMatchObject({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: expect.stringContaining('shape:top-level:')
    })
  })

  it('settleContent 透传到平台校验：第二次校验把内容规则记为 contentNotes 并保留结果', async () => {
    const missingConsensus = output()
    missingConsensus.knownFacts = missingConsensus.knownFacts.filter(claim => claim.factId !== 'mi-fact-consensus')
    const verdict = await validateCalendarEventOutput({ ...context(missingConsensus), settleContent: true })
    expect(verdict.ok).toBe(true)
    if (verdict.ok) {
      expect(verdict.contentNotes?.some(note => note.rule === 'analysis-macro-release-missing-field')).toBe(true)
    }
  })

  it('日历档没有专属自审：槽位显式返回 undefined', () => {
    expect(calendarSelfReview(context(output()) as never)).toBeUndefined()
  })
})
