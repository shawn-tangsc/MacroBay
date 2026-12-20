import { createHash } from 'node:crypto'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AnalysisRun, EvidenceSnapshot, EventGroup } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisTimelineService } from '../analysisTimelineService'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'
import { marketAnalysisRunViewFields } from '@platform/ai/analysis-run/read/marketAnalysisRunViewFields'
import { sanitizeDetail } from '../../../desktop/shared/ipc/marketAnalysisTimelineSanitizers'
import { loadMarketAnalysisRunOutcome } from '../../../desktop/shared/ipc/marketAnalysisRunOutcome'

/**
 * 「运行详情在 IPC 上的键集」只有一份（`marketAnalysisRunViewFields`），这条守卫把**真投影**和它
 * 比对集合相等——投影新加一个键、或键表漏登记一个键，都当场红。
 *
 * 为什么需要它：这一路有两个精确键集校验器（详情抽屉、自动会话卡片），各自抄一份键表的下场已经
 * 出现过三次——主进程加键、校验器没跟上，整张卡被判成「读不到」。只修这一次的键不够，要让下一次
 * 加键的提交自己撞上这条用例。
 */
const asOf = '2026-11-30T07:00:00.000Z'
const itemId = 'item-rss:guid:news-1'

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: 'US.CPI|mi-eg-1',
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-11-30T08:00:00.000Z',
  eventRefs: [itemId], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
  supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

function snapshot(): EvidenceSnapshot {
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
    id: 'mi-es-1', schemaVersion: 1, eventGroupId: group.id, asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(id: string, analysisPhase: AnalysisRun['analysisPhase']): AnalysisRun {
  return {
    id, schemaVersion: 1, analysisKind: 'market', moduleId: 'market-state', eventGroupId: group.id,
    snapshotId: 'mi-es-1', snapshotHash: snapshot().snapshotHash, analysisPhase, triggerKey: 'signal.market-state.sharp-move-btc',
    idempotencyKey: `key-${id}`, status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'p', modelId: 'm',
    policyVersion: 'policy', promptVersion: 'prompt', skillVersion: 'skill', outputSchemaVersion: 1,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: asOf, startedAt: null, completedAt: null
  }
}

afterEach(() => vi.unstubAllGlobals())

describe('analysis run view keys', () => {
  it('keeps the projection and the one key table equal, in both directions', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      repository.appendEventGroup(group)
      repository.appendSnapshot(snapshot())
      // 一份首份（已完成，供复盘算「首份完成时刻」）与一份复盘（带失败原因码，供失败详情）。
      repository.enqueueRun(run('mi-ar-initial', 'initial'))
      repository.updateRunStatus({ id: 'mi-ar-initial', status: 'failed', completedAt: asOf })
      repository.enqueueRun(run('mi-ar-review', 'review'))
      repository.updateRunStatus({ id: 'mi-ar-review', status: 'failed', completedAt: asOf, failureCode: 'analysis-invalid-output-schema', failureDetailCode: 'shape:knownFacts' })
      // 账本证据 → `triggerEvidence` 出现。
      repository.appendTriggerLedger({
        id: 'mi-ledger-1', eventGroupId: group.id, triggerKey: 'signal.market-state.sharp-move-btc', changeHash: 'market-state:sharp-move-btc:market:bucket',
        decision: 'queued', reasonCode: 'signal-medium-triggered', snapshotHash: snapshot().snapshotHash, analysisRunId: 'mi-ar-review', createdAt: asOf,
        evidence: {
          signalCount: 1,
          signals: [{
            severity: 'medium', observedAt: asOf,
            window: { unit: 'buckets', amount: 1, bucketMs: 15 * 60 * 1_000, upperBoundMs: 15 * 60 * 1_000 },
            values: { observedPct: 0.92, thresholdPct: 0.75 },
            moduleId: 'market-state', ruleId: 'sharp-move-btc', asset: null
          }]
        }
      })
      const service = createAnalysisTimelineService({ repository, timeZone: () => 'Asia/Shanghai' })

      const projected = service.getAnalysisRun('mi-ar-review')
      const expected = [...marketAnalysisRunViewFields.required, ...marketAnalysisRunViewFields.optional].sort()
      expect(Object.keys(projected).sort()).toEqual(expected)
      // 两个校验器都要吃得下这份真投影：投影加键、或键表漏登记，这里会红。
      expect(sanitizeDetail(
        { analysisRunId: 'mi-ar-review', eventGroupId: group.id, summaryRef: null, status: 'failed' } as never,
        projected, undefined, []
      )).toBeDefined()
      vi.stubGlobal('window', { platform: { products: { invoke: vi.fn(async () => projected) } } })
      return expect(loadMarketAnalysisRunOutcome('mi-ar-review')).resolves.toMatchObject({ state: 'available' })
    } finally {
      repository.close()
    }
  })
})
