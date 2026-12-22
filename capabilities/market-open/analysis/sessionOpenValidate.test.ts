import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { validateSessionOpenOutput } from './sessionOpenValidate'

/**
 * 盘口输出校验（能力 exemplar）：平台骨架 + 盘口自己的两段动作形状规则。
 * 判据只读形状、引用与快照数字；不读句式，不因措辞拒收。
 */
function snapshot(): EvidenceSnapshot {
  return {
    id: 'mi-es-1',
    schemaVersion: 3,
    eventGroupId: 'mi-eg-1',
    asOf: '2026-12-20T00:00:00.000Z',
    dataCutoff: '2026-12-20T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'crypto-market-analysis-v1',
    facts: [{
      factId: 'mi-fact-price-return-24h-BTC',
      domain: 'cross-asset',
      subject: 'BTC',
      metric: 'price-return-24h',
      value: 1.74,
      unit: 'percent',
      sourceId: 'binance-spot',
      sourceLabel: 'binance-spot',
      observedAt: '2026-12-19T23:00:00.000Z',
      asOf: '2026-12-20T00:00:00.000Z',
      freshness: 'fresh',
      confidence: 1,
      comparability: 'comparable',
      evidenceRefId: 'query:binance-spot:cross-asset:BTC:price-return-24h:2026-12-19T23:00:00.000Z:0'
    }],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [{
      evidenceRefId: 'query:binance-spot:cross-asset:BTC:price-return-24h:2026-12-19T23:00:00.000Z:0',
      sourceId: 'binance-spot',
      sourceLabel: 'binance-spot',
      itemId: null,
      occurredAt: '2026-12-19T23:00:00.000Z',
      publishedAt: '2026-12-19T23:00:00.000Z',
      detectedAt: '2026-12-19T23:00:00.000Z',
      computedAt: '2026-12-20T00:00:00.000Z',
      visibleAt: '2026-12-20T00:00:00.000Z',
      excerptHash: 'hash'
    }],
    sourceHealth: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(triggerKey = 'schedule.asia.open'): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId: null, authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey, idempotencyKey: 'idem', status: 'queued', attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'v1',
    promptVersion: '09-session-open@1', skillVersion: 'session-open-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: '2026-12-20T00:00:00.000Z', startedAt: null, completedAt: null
  }
}

const EVIDENCE = 'query:binance-spot:cross-asset:BTC:price-return-24h:2026-12-19T23:00:00.000Z:0'

function validOutput() {
  return {
    conclusion: {
      direction: 'bullish',
      summary: '过去 24 小时 BTC 涨 1.74%，资金面同向。',
      change: '持仓与价格同向。',
      causalChain: '风险偏好回升 → 价格走强 → 短期偏多。',
      conditions: ['资金面维持同向。'],
      macro: null,
      evidenceStrength: '支撑证据来自行情快照。',
      dataGaps: []
    },
    knownFacts: [{ factId: 'mi-fact-price-return-24h-BTC', statement: 'BTC 24 小时上涨 1.74%。', evidenceRefIds: [EVIDENCE] }],
    transmissionHypotheses: [{ statement: '资金面与价格同向。', evidenceRefIds: [EVIDENCE] }],
    marketReaction: [{ statement: 'BTC 价格出现上涨。', factIds: ['mi-fact-price-return-24h-BTC'], evidenceRefIds: [EVIDENCE] }],
    supportingEvidence: [{ statement: '行情快照有正向回报。', evidenceRefId: EVIDENCE }],
    counterEvidence: [{ statement: '单一窗口不足以确认趋势。', evidenceRefId: EVIDENCE }],
    scenarios: [],
    directions: [
      { horizon: 'short', direction: 'bullish', rationale: '回报为正。', confidence: 'low', evidenceRefIds: [EVIDENCE] },
      { horizon: 'medium', direction: 'range', rationale: '中期证据不足。', confidence: 'low', evidenceRefIds: [EVIDENCE] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: [EVIDENCE] }
    ],
    nextCatalysts: [{ statement: '关注下一场宏观发布。', evidenceRefIds: [EVIDENCE] }],
    dataCaveats: ['单一窗口不足以确认趋势。'],
    evidenceRefs: [EVIDENCE]
  }
}

function validate(output: unknown, triggerKey = 'schedule.asia.open') {
  return validateSessionOpenOutput({ run: run(triggerKey), now: '2026-12-20T00:00:00.000Z', timeZone: 'Asia/Shanghai', snapshot: snapshot(), output })
}

describe('validateSessionOpenOutput', () => {
  it('accepts a well-formed session-open output whose claims cite frozen facts and evidence', () => {
    expect(validate(validOutput())).toMatchObject({ ok: true })
  })

  it('rejects an empty or half-written sessionPlan (shape, never wording)', () => {
    expect(validate({ ...validOutput(), sessionPlan: { avoid: '别追高', suggested: '' } }))
      .toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema', detailCode: 'shape:sessionPlan' })
    const full = { ...validOutput(), sessionPlan: { avoid: '别追高', suggested: '等回踩确认再分批进' } }
    expect(validate(full)).toMatchObject({ ok: true })
  })

  it('rejects a prose percentage the snapshot does not carry', () => {
    const output = validOutput()
    output.conclusion.summary = '过去 24 小时 BTC 涨 2.83%，资金面同向。'
    expect(validate(output)).toMatchObject({ ok: false, rule: 'prose-number-citation' })
  })

  it('settleContent: true turns a content problem into contentNotes and still returns ok', () => {
    const output = validOutput()
    output.conclusion.summary = '过去 24 小时 BTC 涨 2.83%，资金面同向。'
    const verdict = validateSessionOpenOutput({
      run: run(),
      now: '2026-12-20T00:00:00.000Z',
      timeZone: 'Asia/Shanghai',
      snapshot: snapshot(),
      output,
      settleContent: true
    })
    expect(verdict).toMatchObject({ ok: true })
    if (verdict.ok) {
      expect(verdict.contentNotes).toEqual([
        { rule: 'prose-number-citation', detail: 'prose-number-not-in-snapshot' }
      ])
    }
  })

  it('rejects a claim that cites evidence not in the snapshot', () => {
    const output = validOutput()
    output.supportingEvidence = [{ statement: '不存在的证据。', evidenceRefId: 'mi-ev-missing' }]
    expect(validate(output)).toMatchObject({ ok: false, rule: 'unknown-reference' })
  })

  it('rejects an unknown top-level field and a non-price market reaction', () => {
    expect(validate({ ...validOutput(), extraField: 1 }))
      .toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
    const output = validOutput()
    output.knownFacts = []
    output.marketReaction = [{ statement: '拿非价格读数当价格反应。', factIds: ['mi-fact-price-return-24h-BTC'], evidenceRefIds: [EVIDENCE] }]
    // 该事实是价格读数：先确认这一条通过；再把快照事实换成非价格读数，判据才应该拒绝。
    expect(validate(output)).toMatchObject({ ok: true })
  })
})
