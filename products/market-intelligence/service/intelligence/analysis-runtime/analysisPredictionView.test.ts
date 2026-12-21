import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type {
  AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot, Prediction, TimelineEntry
} from '@capabilities/briefing/browser'
import { marketAnalysisPredictionViewFields } from '@platform/ai/analysis-run/read/marketAnalysisPredictionViewFields'
import { sanitizeDetail } from '../../../desktop/shared/ipc/marketAnalysisTimelineSanitizers'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisTimelineService } from '../analysisTimelineService'
import { createMarketAnalysisRepository } from '../../../store/marketAnalysisRepository'

/**
 * 预测读口：服务端投给渲染层的键集，必须与渲染端精确键集**集合相等**。
 *
 * 这一路漏一个键的后果比卡片那几次更重：`sanitizeDetail` 里的 `sanitizePredictions` 判不合形状，
 * 整条详情返回 undefined——读者看到「读取失败」，而时间轴的其它行都正常。两边原先是两份手抄的
 * 十二键清单，现在读同一份 `contracts/marketAnalysisPredictionViewFields`。
 *
 * 守卫不用手搓形状：真仓库建组→快照→运行→写摘要与预测，读回库里真正的行，再用**真服务投影**
 * 喂渲染端。
 */
const asOf = '2026-11-30T07:00:00.000Z'
const itemId = 'item-rss:guid:news-1'

function group(id: string): EventGroup {
  return {
    id, schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|${id}`,
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-11-30T08:00:00.000Z',
    eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
}

function snapshot(eventGroupId: string): EvidenceSnapshot {
  const facts = [{
    factId: 'fact-A', domain: 'macro' as const, subject: 'US.CPI', metric: 'actual', value: '3.2', unit: 'percent',
    sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
    confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
  }]
  const evidenceRefs = [{
    evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId, occurredAt: asOf,
    publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
    excerptHash: createHash('sha256').update('ev-A').digest('hex')
  }]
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

function summary(eventGroupId: string): AnalysisSummary {
  return {
    id: 'mi-as-prediction', schemaVersion: 3, analysisKind: 'market', analysisRunId: 'mi-ar-prediction',
    eventGroupId, version: 1, proseLanguage: 'zh-CN',
    conclusion: {
      direction: 'range', summary: '区间内来回。', change: '本次没有新变化。', causalChain: '资金面平稳 → 价格区间。',
      conditions: [], macro: null, evidenceStrength: null, dataGaps: []
    },
    knownFacts: [{ factId: 'fact-A', statement: 'CPI 实际值为 3.2。', evidenceRefIds: ['ev-A'] }],
    transmissionHypotheses: [], marketReaction: [], supportingEvidence: [], counterEvidence: [],
    scenarios: [], directions: [], nextCatalysts: [], dataCaveats: [], evidenceRefs: ['ev-A'], createdAt: asOf
  }
}

function prediction(summaryId: string): Prediction {
  return {
    id: 'mi-pr-1', schemaVersion: 1, summaryId, asset: 'BTC',
    horizonStart: '2026-11-30T07:00:00.000Z', horizonEnd: '2026-12-01T07:00:00.000Z',
    baseCase: '区间内震荡。', conditions: ['ETF 净流入延续'], invalidation: '跌破区间下沿。',
    nextCatalyst: '下一场 CPI 发布', status: 'pending', verificationDueAt: '2026-12-01T07:00:00.000Z', createdAt: asOf
  }
}

function entry(eventGroupId: string, analysisRunId: string, summaryRef: string): TimelineEntry {
  return {
    id: 'mi-tl-prediction', schemaVersion: 1, eventGroupId, analysisRunId, kind: 'analysis', status: 'published',
    occurredAt: asOf, summaryRef, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1
  }
}

function realProjections() {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  const eventGroupId = 'mi-eg-prediction'
  const writtenSummary = summary(eventGroupId)
  const writtenEntry = entry(eventGroupId, 'mi-ar-prediction', writtenSummary.id)
  repository.appendEventGroup(group(eventGroupId))
  repository.appendSnapshot(snapshot(eventGroupId))
  repository.enqueueRun(run('mi-ar-prediction', eventGroupId))
  repository.claimRun('mi-ar-prediction', asOf)
  repository.commitSuccessfulAnalysis({
    runId: 'mi-ar-prediction', summary: writtenSummary, predictions: [prediction(writtenSummary.id)],
    timeline: writtenEntry, recordGroupPointer: true
  })
  const service = createAnalysisTimelineService({ repository, timeZone: () => 'Asia/Shanghai' })
  return {
    service,
    entry: service.getTimelineEntry(writtenEntry.id),
    // 库里真正那一行（含 schemaVersion），用来钉「投影恰好只去掉它」。
    stored: repository.listPredictions(writtenSummary.id),
    projected: service.listPredictions(writtenSummary.id)
  }
}

describe('prediction view keys', () => {
  it('keeps the server projection and the renderer key table equal, in both directions', () => {
    const { projected } = realProjections()
    expect(projected).toHaveLength(1)
    // 相等即两个方向都比：投影少一个键、多一个键都会红。
    expect(Object.keys(projected[0]!).sort()).toEqual([...marketAnalysisPredictionViewFields].sort())
  })

  it('drops exactly schemaVersion and nothing else from the stored row', () => {
    const { stored, projected } = realProjections()
    const storedWithoutVersion = Object.keys(stored[0]!).filter((key) => key !== 'schemaVersion').sort()
    expect(Object.keys(projected[0]!).sort()).toEqual(storedWithoutVersion)
  })

  it('lets the renderer read the whole detail from the real projections', () => {
    const { service, entry, projected } = realProjections()
    const detail = sanitizeDetail(entry, service.getAnalysisRun('mi-ar-prediction'), service.getSummary('mi-as-prediction'), projected)
    expect(detail).toBeDefined()
    expect(detail?.detail.predictions).toHaveLength(1)
  })
})
