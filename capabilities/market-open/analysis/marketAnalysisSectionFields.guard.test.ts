import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { validateAnalysisModelOutput } from './analysisOutputValidator'
import {
  createMarketAnalysisRepository,
  registerMarketAnalysisRepositoryExtension
} from '@platform/ai/analysis-run/store/marketAnalysisRepositoryAssembly'
import { registerWorkLogActorResolver } from '@platform/agent-hall/contracts/workLogActorResolution'
import { sanitizeSummary } from '@platform/ai/analysis-run/read/marketAnalysisTimelineSanitizers'

// 这条守卫只需要平台分析库的写读链路；仓库扩展用最小桩，避免把产品装配拉进能力测试。
registerMarketAnalysisRepositoryExtension({
  signalEvidence: {},
  rewriteRefusedError: () => new Error('section-guard-stub'),
  triggerPolicy: {
    moduleIdOfTriggerKey: () => undefined,
    mismatchError: 'section-guard-stub',
    analysisRunLineOf: () => 'market'
  }
})

// 仓库写成功行会经工作记录唯一入口：这条守卫不测角色映射，给一个可解析的桩即可。
registerWorkLogActorResolver({
  actorOfRoleKey: () => 'zodiac-rat',
  actorForTrigger: () => 'zodiac-rat'
})

/**
 * **体系守卫**：模型输出每一段的「这一段认哪些键」，写入侧判据与渲染侧校验器读同一份
 * （`marketAnalysisSectionFields`）。
 *
 * 为什么需要它：两边各手抄一份的下场已经发生过三次——`analysisKind`、`moduleId`、
 * `nextCatalysts[].calendarEventKey`。前两次读者看到「读取失败」，第三次也是；每一次数据都是好的，
 * 坏的是两份抄本漂移。这里不做「读代码猜测」：**真仓库**建组→快照→运行→写摘要，再从库里读回
 * `payload_json` 喂给 `sanitizeSummary`；写入侧用同一份快照走 `validateAnalysisModelOutput`。
 * 把某一段的某个键从共享表里删掉，这条就当场红。
 */
const asOf = '2026-11-30T07:00:00.000Z'
const calendarEvidenceRefId = 'macro-calendar:source-fed:event-1'

function group(id: string): EventGroup {
  return {
    id, schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|${id}`,
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-11-30T08:00:00.000Z',
    eventRefs: ['item-rss:guid:news-1'], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
}

function snapshot(eventGroupId: string): EvidenceSnapshot {
  const facts = [
    {
      factId: 'fact-A', domain: 'macro' as const, subject: 'US.CPI', metric: 'actual', value: '3.2', unit: 'percent',
      sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
      confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
    },
    {
      factId: 'fact-P', domain: 'cross-asset' as const, subject: 'BTC', metric: 'price-return-24h', value: 1.2, unit: 'percent',
      sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
      confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-P'
    },
    {
      factId: 'fact-calendar', domain: 'macro' as const, subject: 'US.CPI', metric: 'calendar-release', value: '3.2',
      unit: 'percent', sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
      confidence: 1, comparability: 'comparable' as const, evidenceRefId: calendarEvidenceRefId
    }
  ]
  const evidenceRefs = [
    {
      evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId: 'item-rss:guid:news-1',
      occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
      excerptHash: createHash('sha256').update('ev-A').digest('hex')
    },
    {
      evidenceRefId: 'ev-P', sourceId: 'source-fed', sourceLabel: '官方', itemId: 'item-rss:guid:news-1',
      occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
      excerptHash: createHash('sha256').update('ev-P').digest('hex')
    },
    {
      evidenceRefId: calendarEvidenceRefId, sourceId: 'source-fed', sourceLabel: '官方', itemId: 'item-rss:guid:news-1',
      occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
      excerptHash: createHash('sha256').update(calendarEvidenceRefId).digest('hex')
    }
  ]
  return {
    id: `mi-es-${eventGroupId}`, schemaVersion: 1, eventGroupId, asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(id: string, eventGroupId: string): AnalysisRun {
  const frozen = snapshot(eventGroupId)
  return {
    id, schemaVersion: 1, analysisKind: 'market', moduleId: null, eventGroupId,
    snapshotId: frozen.id, snapshotHash: frozen.snapshotHash, analysisPhase: 'initial',
    triggerKey: 'manual.request', idempotencyKey: `key-${id}`, status: 'queued', attempt: 1,
    retryOfRunId: null, modelProviderId: 'p', modelId: 'm', policyVersion: 'policy', promptVersion: 'prompt',
    skillVersion: 'skill', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
    failureDetailCode: null, validationMode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
}

/** 模型真的会写出来的那段输出：每段都带齐该段键表里的键。 */
function modelOutput() {
  return {
    conclusion: {
      direction: 'range', summary: '区间内来回。', change: '本次没有新变化。', causalChain: '资金面平稳 → 价格区间。',
      conditions: [], macro: null, evidenceStrength: null, dataGaps: []
    },
    knownFacts: [{ factId: 'fact-A', statement: 'CPI 实际值为 3.2。', evidenceRefIds: ['ev-A'] }],
    transmissionHypotheses: [{ statement: '资金面平稳先传导到区间。', evidenceRefIds: ['ev-A'] }],
    // 情景：模型被要求写「什么情况下我错了」，失效条件引用的是快照里真有的事实。
    scenarios: [
      {
        asset: 'BTC' as const, horizon: '0-15m' as const, baseCase: '快速下探后收回。', conditions: ['成交量放大'],
        invalidation: { kind: 'fact' as const, factId: 'fact-A', relation: 'below' as const, statement: '高频 CPI 读数掉回 3.0 以下。' }, status: 'pending' as const
      },
      {
        asset: 'ETH' as const, horizon: '1d-3d' as const, baseCase: '跟随 BTC 区间。', conditions: ['资金费率转负'],
        invalidation: { kind: 'fact' as const, factId: 'fact-A', relation: 'above' as const, statement: 'CPI 读数升过 3.6。' }, status: 'pending' as const
      }
    ],
    // 价格反应只收价格读数（`price-return-*` + 新鲜）：这里引用的是那条 24 小时价格收益。
    marketReaction: [{ statement: '价格反应有限。', factIds: ['fact-P'], evidenceRefIds: ['ev-P'] }],
    supportingEvidence: [{ statement: '资金面平稳支撑区间判断。', evidenceRefId: 'ev-A' }],
    counterEvidence: [{ statement: '成交额没有放大，区间可能被打破。', evidenceRefId: 'ev-A' }],
    directions: (['short', 'medium', 'long'] as const).map((horizon) => ({
      horizon, direction: 'range', rationale: '资金面没有给出方向。', confidence: 'low' as const, evidenceRefIds: ['ev-A']
    })),
    // 这条催化剂指向日历上的某一场：写入侧允许 `calendarEventKey`，渲染侧必须认得它。
    nextCatalysts: [{ statement: '关注下一场 CPI 发布。', evidenceRefIds: ['ev-A'], calendarEventKey: 'event-1' }],
    dataCaveats: [],
    evidenceRefs: ['ev-A']
  }
}

function summary(eventGroupId: string): AnalysisSummary {
  const output = modelOutput()
  return {
    id: 'mi-as-shape-1', schemaVersion: 3, analysisKind: 'market', analysisRunId: 'mi-ar-shape-1',
    eventGroupId, version: 1, proseLanguage: 'zh-CN',
    conclusion: output.conclusion as AnalysisSummary['conclusion'],
    knownFacts: output.knownFacts, transmissionHypotheses: output.transmissionHypotheses,
    marketReaction: output.marketReaction, supportingEvidence: output.supportingEvidence,
    counterEvidence: output.counterEvidence, scenarios: output.scenarios,
    directions: output.directions,
    nextCatalysts: output.nextCatalysts, dataCaveats: output.dataCaveats, evidenceRefs: output.evidenceRefs,
    createdAt: asOf
  }
}

function storedSummary(): AnalysisSummary {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  const eventGroupId = 'mi-eg-shape'
  repository.appendEventGroup(group(eventGroupId))
  repository.appendSnapshot(snapshot(eventGroupId))
  repository.enqueueRun(run('mi-ar-shape-1', eventGroupId))
  repository.claimRun('mi-ar-shape-1', asOf)
  const written = summary(eventGroupId)
  repository.commitSuccessfulAnalysis({ runId: 'mi-ar-shape-1', summary: written, predictions: [] })
  // 读回来的是**库里真正那一行**的 payload_json，不是测试里手搓的形状。
  const stored = repository.getSummary(written.id)
  if (!stored) throw new Error('summary-not-persisted')
  return stored
}

describe('section key tables are shared by the writer and the renderer', () => {
  it('reads the real persisted summary: every section carries exactly the keys both sides allow', () => {
    // 读侧：库里真正那一行 → 渲染端必须可读。
    expect(sanitizeSummary(storedSummary())).toBeDefined()
    // 写侧：同一段输出 → 校验器必须放行（它读的是同一份键表）。
    expect(validateAnalysisModelOutput(JSON.stringify(modelOutput()), snapshot('mi-eg-shape'))).toMatchObject({ ok: true })
  })

  it('rejects a section record that carries a key neither side allows', () => {
    const stored = storedSummary()
    const tampered = {
      ...stored,
      nextCatalysts: [{ statement: '关注下一场 CPI 发布。', evidenceRefIds: ['ev-A'], calendarEventKey: 'event-1', calendarEventId: 'event-1' }]
    }
    // 两边都必须拒绝：多一个键就不是「认得但不用」，而是契约外的自造字段。
    expect(sanitizeSummary(tampered)).toBeUndefined()
    const output = { ...modelOutput(), nextCatalysts: tampered.nextCatalysts }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:nextCatalysts'
    })
  })

  it('rejects a fact-claim record that carries a key neither side allows', () => {
    const stored = storedSummary()
    const tampered = { ...stored, knownFacts: [{ ...stored.knownFacts[0]!, metric: 'actual' }] }
    expect(sanitizeSummary(tampered)).toBeUndefined()
    const output = { ...modelOutput(), knownFacts: tampered.knownFacts }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:knownFacts'
    })
    // 正常那条仍然要放行：拒绝的是自造字段，不是这一段本身。
    expect(sanitizeSummary(stored)).toBeDefined()
  })

  it('rejects a market-reaction record that carries a key neither side allows', () => {
    const stored = storedSummary()
    const tampered = { ...stored, marketReaction: [{ ...stored.marketReaction[0]!, factId: 'fact-P' }] }
    expect(sanitizeSummary(tampered)).toBeUndefined()
    const output = { ...modelOutput(), marketReaction: tampered.marketReaction }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:marketReaction'
    })
    expect(sanitizeSummary(stored)).toBeDefined()
  })

  it('rejects a direction record that carries a key neither side allows', () => {
    const stored = storedSummary()
    const tampered = {
      ...stored,
      directions: stored.directions.map((entry, index) => index === 0 ? { ...entry, horizonLabel: '短期' } : entry)
    }
    expect(sanitizeSummary(tampered)).toBeUndefined()
    const output = { ...modelOutput(), directions: tampered.directions }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:directions'
    })
    expect(sanitizeSummary(stored)).toBeDefined()
  })

  it('rejects a transmission-hypothesis record that carries a key neither side allows', () => {
    const stored = storedSummary()
    const tampered = { ...stored, transmissionHypotheses: [{ ...stored.transmissionHypotheses[0]!, metric: 'actual' }] }
    expect(sanitizeSummary(tampered)).toBeUndefined()
    const output = { ...modelOutput(), transmissionHypotheses: tampered.transmissionHypotheses }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:transmissionHypotheses'
    })
    expect(sanitizeSummary(stored)).toBeDefined()
  })

  it('rejects evidence records that carry a key neither side allows', () => {
    // 两段共用同一个判据（`isEvidenceClaims(fields)`），所以两段各验一次：只改一段就会漏另一段。
    for (const [section, rule] of [['supportingEvidence', 'shape:supportingEvidence'], ['counterEvidence', 'shape:counterEvidence']] as const) {
      const stored = storedSummary()
      const items = stored[section].map((item) => ({ ...item, evidenceRefIds: ['ev-A'] }))
      expect(sanitizeSummary({ ...stored, [section]: items })).toBeUndefined()
      const output = { ...modelOutput(), [section]: items }
      expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
        ok: false, errorCode: 'analysis-invalid-output-schema', rule
      })
      expect(sanitizeSummary(stored)).toBeDefined()
    }
  })

  it('reads an old summary whose conclusion still carries the read-only newsImpact key', () => {
    // 旧摘要（schema 3，R37 那批）里 `newsImpact` 还在：渲染端必须认得，少认一个键就整份读不出。
    const stored = storedSummary()
    const historical = {
      ...stored,
      conclusion: { ...stored.conclusion!, newsImpact: { verdict: 'evaluated', checks: [] } }
    }
    expect(sanitizeSummary(historical)).toBeDefined()
  })

  it('still refuses a new output that writes the read-only newsImpact key', () => {
    // 认得 ≠ 允许写：写入侧只认 `writtenKeys`，模型在新输出里带 `newsImpact` 就是自造字段。
    const output = {
      ...modelOutput(),
      conclusion: { ...modelOutput().conclusion, newsImpact: { verdict: 'evaluated', checks: [] } }
    }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toEqual({
      ok: false, errorCode: 'analysis-invalid-output-schema', rule: 'shape:conclusion'
    })
  })

  it('reads both scenarios and their invalidation sentences from the real persisted summary', () => {
    // 这一段此前读侧从来没读过：模型被要求写「什么情况下我错了」，界面上一个字都没有。
    const stored = storedSummary()
    const scenarios = sanitizeSummary(stored)?.scenarios
    expect(scenarios).toHaveLength(2)
    expect(scenarios?.[0]).toMatchObject({ asset: 'BTC', horizon: '0-15m', baseCase: '快速下探后收回。' })
    // 失效条件取的是那句话，不是结构里的 factId。
    expect(scenarios?.[0]?.invalidation).toBe('高频 CPI 读数掉回 3.0 以下。')
  })

  it('keeps an old summary readable when its scenarios were empty or still a plain sentence', () => {
    const stored = storedSummary()
    // 旧摘要的常态：这一段一直在，但可以是空的。
    const empty = sanitizeSummary({ ...stored, scenarios: [] })
    expect(empty).toBeDefined()
    expect(empty?.scenarios).toBeUndefined()
    // 更旧的记录里失效条件本身就是一句话（字符串那支）。
    const legacy = {
      ...stored,
      scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '区间内来回。', conditions: ['成交量放大'], invalidation: '跌破 58,000。', status: 'pending' }]
    }
    expect(sanitizeSummary(legacy)?.scenarios?.[0]?.invalidation).toBe('跌破 58,000。')
  })

  it('accepts a catalyst without the optional key on both sides', () => {
    const stored = storedSummary()
    expect(sanitizeSummary({ ...stored, nextCatalysts: [{ statement: '关注下一场 CPI 发布。', evidenceRefIds: ['ev-A'] }] })).toBeDefined()
    const output = { ...modelOutput(), nextCatalysts: [{ statement: '关注下一场 CPI 发布。', evidenceRefIds: ['ev-A'] }] }
    expect(validateAnalysisModelOutput(JSON.stringify(output), snapshot('mi-eg-shape'))).toMatchObject({ ok: true })
  })
})
