import { describe, expect, it } from 'vitest'

import type { AnalysisRun } from '@platform/ai/analysis-run/contracts/analysisRun'
import type { EvidenceSnapshot } from '@platform/ai/analysis-run/contracts/analysisEvidence'

import { validateCapitalOutput } from './capitalValidation'

/**
 * 资金面输出校验：平台骨架 + 资金面输出契约（段落键表、输出形状、快照引用）。
 * 只查事实与结构，不读句式；不因措辞拒收。
 */
const STABLE_EVIDENCE = 'query:defillama-stablecoins:capital:stablecoins:current-usd:2026-12-19T00:00:00.000Z:0'
const ETF_EVIDENCE = 'query:cryptoetf-etf-flows:capital:BTC:etf-net-flow-3d-usd:2026-12-19T00:00:00.000Z:0'
const PRICE_EVIDENCE = 'query:binance-spot:cross-asset:BTC:price-return-24h:2026-12-19T23:00:00.000Z:0'

function snapshot(): EvidenceSnapshot {
  return {
    id: 'mi-es-1',
    schemaVersion: 3,
    eventGroupId: 'mi-eg-1',
    asOf: '2026-12-20T00:00:00.000Z',
    dataCutoff: '2026-12-20T00:00:00.000Z',
    snapshotHash: 'hash-1',
    profileId: 'crypto-market-analysis-v1',
    facts: [
      {
        factId: 'mi-fact-current-usd', domain: 'capital', subject: 'stablecoins', metric: 'current-usd',
        value: 280_000_000_000, unit: 'USD', sourceId: 'defillama-stablecoins', sourceLabel: 'defillama-stablecoins',
        observedAt: '2026-12-19T00:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh', confidence: 1,
        comparability: 'comparable', evidenceRefId: STABLE_EVIDENCE
      },
      {
        factId: 'mi-fact-etf-3d', domain: 'capital', subject: 'BTC', metric: 'etf-net-flow-3d-usd',
        value: -150_000_000, unit: 'USD', sourceId: 'cryptoetf-etf-flows', sourceLabel: 'cryptoetf-etf-flows',
        observedAt: '2026-12-19T00:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh', confidence: 1,
        comparability: 'comparable', evidenceRefId: ETF_EVIDENCE
      },
      {
        factId: 'mi-fact-price-return-24h', domain: 'cross-asset', subject: 'BTC', metric: 'price-return-24h',
        value: 1.74, unit: 'percent', sourceId: 'binance-spot', sourceLabel: 'binance-spot',
        observedAt: '2026-12-19T23:00:00.000Z', asOf: '2026-12-20T00:00:00.000Z', freshness: 'fresh', confidence: 1,
        comparability: 'comparable', evidenceRefId: PRICE_EVIDENCE
      }
    ],
    missingDomains: [],
    caveats: [],
    evidenceRefs: [STABLE_EVIDENCE, ETF_EVIDENCE, PRICE_EVIDENCE].map(evidenceRefId => ({
      evidenceRefId,
      sourceId: 'source-1',
      sourceLabel: 'source-1',
      itemId: null,
      occurredAt: '2026-12-19T00:00:00.000Z',
      publishedAt: '2026-12-19T00:00:00.000Z',
      detectedAt: '2026-12-19T00:00:00.000Z',
      computedAt: '2026-12-20T00:00:00.000Z',
      visibleAt: '2026-12-20T00:00:00.000Z',
      excerptHash: 'hash'
    })),
    sourceHealth: [],
    createdAt: '2026-12-20T00:00:00.000Z',
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'market', moduleId: 'capital', authorBotId: null,
    triggerEventKey: null, eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'hash-1',
    analysisPhase: 'initial', triggerKey: 'signal.capital.stablecoin-flow-7d', idempotencyKey: 'idem',
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
    policyVersion: 'v1', promptVersion: 'capital-v1', skillVersion: 'funds-skill-v1', outputSchemaVersion: 3,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: '2026-12-20T00:00:00.000Z', startedAt: null, completedAt: null
  }
}

function validOutput() {
  return {
    conclusion: {
      direction: 'bearish',
      summary: 'ETF 三日在流出，价格却没跌。',
      change: 'BTC 三日净流出 1.5 亿美元。',
      causalChain: 'ETF 撤出 → 边际买盘减弱 → 反弹缺承接。',
      conditions: ['三日净流继续为负。'],
      macro: null,
      evidenceStrength: '资金面证据来自 ETF 与稳定币快照。',
      dataGaps: []
    },
    knownFacts: [
      { factId: 'mi-fact-current-usd', statement: '稳定币总供给 2800 亿美元。', evidenceRefIds: [STABLE_EVIDENCE] },
      { factId: 'mi-fact-etf-3d', statement: 'BTC 现货 ETF 三日净流出 1.5 亿美元。', evidenceRefIds: [ETF_EVIDENCE] }
    ],
    transmissionHypotheses: [{ statement: '资金撤出会削弱反弹承接。', evidenceRefIds: [ETF_EVIDENCE] }],
    marketReaction: [{ statement: 'BTC 价格出现上涨。', factIds: ['mi-fact-price-return-24h'], evidenceRefIds: [PRICE_EVIDENCE] }],
    supportingEvidence: [{ statement: 'ETF 三日在净流出。', evidenceRefId: ETF_EVIDENCE }],
    counterEvidence: [{ statement: '价格尚未下跌。', evidenceRefId: PRICE_EVIDENCE }],
    scenarios: [],
    directions: [
      { horizon: 'short', direction: 'range', rationale: '资金在出但价格没跌。', confidence: 'low', evidenceRefIds: [ETF_EVIDENCE] },
      { horizon: 'medium', direction: 'bearish', rationale: 'ETF 三日为负。', confidence: 'low', evidenceRefIds: [ETF_EVIDENCE] },
      { horizon: 'long', direction: 'range', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: [STABLE_EVIDENCE] }
    ],
    nextCatalysts: [{ statement: '关注下一批 ETF 净流。', evidenceRefIds: [ETF_EVIDENCE] }],
    dataCaveats: ['价格读数只有一个窗口。'],
    evidenceRefs: [STABLE_EVIDENCE, ETF_EVIDENCE, PRICE_EVIDENCE]
  }
}

async function validate(output: unknown, settleContent?: boolean) {
  return validateCapitalOutput({
    run: run(),
    now: '2026-12-20T00:00:00.000Z',
    timeZone: 'Asia/Shanghai',
    snapshot: snapshot(),
    output,
    ...(settleContent === undefined ? {} : { settleContent }),
    getLanguage: async () => 'zh-CN'
  })
}

describe('validateCapitalOutput', () => {
  it('接受一份引用冻结事实与证据、形状合规的资金面输出', async () => {
    await expect(validate(validOutput())).resolves.toMatchObject({ ok: true })
  })

  it('拒收引用快照里不存在的证据引用', async () => {
    const output = validOutput()
    output.supportingEvidence = [{ statement: 'ETF 三日在净流出。', evidenceRefId: 'missing-ref' }]
    await expect(validate(output)).resolves.toMatchObject({ ok: false, errorCode: 'analysis-missing-evidence', rule: 'unknown-reference' })
  })

  it('拒收快照里没有出处的百分数，但不读句式', async () => {
    const output = validOutput()
    output.conclusion.summary = 'ETF 三日净流出，占了 3.75% 的总量。'
    await expect(validate(output)).resolves.toMatchObject({ ok: false, rule: 'prose-number-citation' })
  })

  it('settleContent 透传：第二次校验把内容规则记进 contentNotes 并照常返回 ok', async () => {
    const output = validOutput()
    output.conclusion.summary = 'ETF 三日净流出，占了 3.75% 的总量。'
    const settled = await validate(output, true)
    expect(settled).toMatchObject({ ok: true })
    expect((settled as Readonly<{ contentNotes?: readonly unknown[] }>).contentNotes?.length ?? 0).toBeGreaterThan(0)
  })

  it('sessionPlan 若出现必须两段齐全，缺一段是形状错', async () => {
    await expect(validate({ ...validOutput(), sessionPlan: { avoid: '不追高', suggested: '' } }))
      .resolves.toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema', detailCode: 'shape:sessionPlan' })
    await expect(validate({ ...validOutput(), sessionPlan: { avoid: '不追高', suggested: '等下一轮读数确认' } }))
      .resolves.toMatchObject({ ok: true })
  })

  it('缺必填段或未知段是形状错', async () => {
    const missing = { ...validOutput() } as Record<string, unknown>
    delete missing.nextCatalysts
    await expect(validate(missing)).resolves.toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
    await expect(validate({ ...validOutput(), extraSection: [] }))
      .resolves.toMatchObject({ ok: false, errorCode: 'analysis-invalid-output-schema' })
  })
})
