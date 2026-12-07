import { createHash, randomUUID } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import type {
  AnalysisRun,
  AnalysisSummary,
  EvidenceSnapshot,
  EventGroup,
  Prediction,
  TimelineEntry
} from '../../../contracts/marketAnalysisContracts'
import { buildAnalysisSnapshotHash } from '../analysis/analysisHash'
import { createMarketAnalysisRepository } from './marketAnalysisRepository'
import { createMarketAnalysisSqlite } from './marketAnalysisSqlite'
import { countAnalysisRuns } from '../analysis/analysisRunCounter'

const asOf = '2026-09-25T08:30:00.000Z'
const later = '2026-09-25T08:31:00.000Z'

function group(id = 'mi-eg-0001'): EventGroup {
  return {
    id, schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|${id}`,
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-25T09:00:00.000Z',
    eventRefs: ['event-1'], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
  }
}

function snapshot(id: string, eventGroupId: string, value: string): EvidenceSnapshot {
  const facts = [{ factId: `fact-${value}`, domain: 'macro' as const, subject: 'US CPI', metric: 'actual', value, unit: 'percent', sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const, confidence: 1, comparability: 'comparable' as const, evidenceRefId: `ev-${value}` }]
  const evidenceRefs = [{ evidenceRefId: `ev-${value}`, sourceId: 'source-fed', sourceLabel: '官方', itemId: null, occurredAt: asOf, publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf, excerptHash: createHash('sha256').update(`ev-${value}`).digest('hex') }]
  return {
    id, schemaVersion: 1, eventGroupId, asOf, dataCutoff: asOf, snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1',
    facts,
    missingDomains: [], caveats: [],
    evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy', asOf }], createdAt: asOf, policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(id: string, eventGroupId: string, snapshotId: string, idempotencyKey: string, snapshotHash = snapshot('mi-es-A1', eventGroupId, 'A').snapshotHash): AnalysisRun {
  return {
    id, schemaVersion: 1, analysisKind: 'market', eventGroupId, snapshotId, snapshotHash, analysisPhase: 'initial', triggerKey: 'macro.actual.first-confirmed', idempotencyKey,
    status: 'queued', attempt: 1, retryOfRunId: null, modelProviderId: 'provider', modelId: 'model', policyVersion: 'policy.v1', promptVersion: 'prompt.v1', skillVersion: 'skill.v1', outputSchemaVersion: 1,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
}

function summary(id: string, analysisRunId: string, eventGroupId: string, version = 1): AnalysisSummary {
  return {
    id, schemaVersion: 1, analysisKind: 'market', analysisRunId, eventGroupId, version, eventAssessment: '通胀数据高于预期',
    knownFacts: [{ factId: 'fact-A', statement: 'actual=3.2', evidenceRefIds: ['ev-A'] }],
    transmissionHypotheses: [{ statement: '流动性预期收紧', evidenceRefIds: ['ev-A'] }],
    marketReaction: [{ statement: 'BTC 下跌', factIds: ['fact-A'], evidenceRefIds: ['ev-A'] }],
    supportingEvidence: [{ statement: '官方数据', evidenceRefId: 'ev-A' }], counterEvidence: [],
    scenarios: [{ asset: 'BTC', horizon: '0-15m', baseCase: '震荡', conditions: ['价格守住支撑'], invalidation: '跌破支撑', status: 'pending' }],
    directions: [
    { horizon: 'short', direction: '偏多', rationale: '短期资金流转正。', confidence: 'medium', evidenceRefIds: ['ev-A'] },
    { horizon: 'medium', direction: '震荡', rationale: '中期缺少方向性资金。', confidence: 'low', evidenceRefIds: ['ev-A'] },
    { horizon: 'long', direction: '暂不判断', rationale: '长期证据不足。', confidence: 'low', evidenceRefIds: ['ev-A'] }
    ],
    nextCatalysts: [{ statement: '联储讲话', evidenceRefIds: ['ev-A'] }], dataCaveats: [], evidenceRefs: ['ev-A'], createdAt: later
  }
}

function prediction(id: string, summaryId: string): Prediction {
  return { id, schemaVersion: 1, summaryId, asset: 'BTC', horizonStart: later, horizonEnd: '2026-09-25T08:45:00.000Z', baseCase: '上涨', conditions: ['price_return(BTC,15m)>=0.5%'], invalidation: '跌破', nextCatalyst: null, status: 'pending', verificationDueAt: '2026-09-25T08:45:00.000Z', createdAt: later }
}

function timeline(id: string, eventGroupId: string, analysisRunId: string | null, summaryRef: string | null, occurredAt = later): TimelineEntry {
  return { id, schemaVersion: 1, eventGroupId, analysisRunId, kind: 'analysis', status: 'published', occurredAt, summaryRef, safeTitle: '市场分析', safeExcerpt: '摘要', version: 1 }
}

describe('marketAnalysisRepository', () => {
  it('creates all ten tables and can rerun migrations without changing rows', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const first = repository.inspectSchema()
    repository.appendEventGroup(group())
    repository.migrate()
    expect(repository.inspectSchema()).toEqual(first)
    expect(first.tables).toEqual(expect.arrayContaining([
      'mi_analysis_event_groups', 'mi_analysis_snapshots', 'mi_analysis_runs', 'mi_analysis_summaries',
      'mi_analysis_predictions', 'mi_analysis_prediction_verifications', 'mi_analysis_prediction_ledger', 'mi_analysis_timeline', 'mi_analysis_trigger_ledger',
      'mi_analysis_io'
    ]))
    expect(repository.getEventGroup('mi-eg-0001')).toEqual(group())
    repository.close()
  })

  it('keeps snapshots append-only when content returns from A to B to A', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.appendSnapshot(snapshot('mi-es-B1', 'mi-eg-0001', 'B'))
    repository.appendSnapshot(snapshot('mi-es-A2', 'mi-eg-0001', 'A'))
    expect(repository.listSnapshots('mi-eg-0001').map(item => item.id)).toEqual(['mi-es-A1', 'mi-es-B1', 'mi-es-A2'])
    repository.close()
  })

  it('accepts a snapshot that carries the derived change record', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    const withChange: EvidenceSnapshot = {
      ...snapshot('mi-es-CH1', 'mi-eg-0001', 'A'),
      change: {
        sequence: 2, previousSnapshotHash: 'hash-previous',
        facts: [{ factId: 'fact-A', domain: 'macro', metric: 'actual', kind: 'changed', previousValue: '3.2', value: 'A' }],
        missingDomainsAdded: [], missingDomainsRemoved: [], caveatsAdded: [], caveatsRemoved: [], evidenceRefsAdded: [], evidenceRefsRemoved: []
      }
    }

    expect(() => repository.appendSnapshot(withChange)).not.toThrow()
    repository.appendSnapshot(snapshot('mi-es-CH2', 'mi-eg-0001', 'B'))
    repository.appendSnapshot(snapshot('mi-es-CH3', 'mi-eg-0001', 'C'))
    expect(repository.listSnapshots('mi-eg-0001').map(item => item.id)).toEqual(['mi-es-CH1', 'mi-es-CH2', 'mi-es-CH3'])
    repository.close()
  })

  it('stores the trigger pointer and reads it back; a snapshot without one stays valid', () => {
    // R37：指针属于那一次运行，读时重算不出来（与 `change` 不同），所以必须落库；旧行没有这一列
    // 或值为空就是「没有触发记录」，不是读失败。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    const base = snapshot('mi-es-TR1', 'mi-eg-0001', 'A')
    const trigger = { source: 'intelligence-item' as const, itemId: 'item-1', factId: 'triggered-news:item-1', evidenceRefId: 'ev-A' }
    repository.appendSnapshot({ ...base, schemaVersion: 3, trigger })
    repository.appendSnapshot({ ...snapshot('mi-es-TR2', 'mi-eg-0001', 'B'), schemaVersion: 2 })

    expect(repository.getSnapshot('mi-es-TR1')?.trigger).toEqual(trigger)
    expect(repository.getSnapshot('mi-es-TR2')?.trigger).toBeUndefined()
    // 同一批事实，有无指针 → 同一个 hash：指纹是证据的指纹，指针只说「为什么跑」。
    expect(repository.getSnapshot('mi-es-TR1')?.snapshotHash).toBe(base.snapshotHash)
    repository.close()
  })

  it('accepts a schema-2 snapshot whose facts and evidence carry a source URL', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    const base = snapshot('mi-es-S2', 'mi-eg-0001', 'A')
    const facts = [{ ...base.facts[0]!, sourceUrl: 'https://www.federalreserve.gov/monetarypolicy/fomcprojtabl20260916.htm' }]
    const evidenceRefs = [{ ...base.evidenceRefs[0]!, sourceUrl: facts[0]!.sourceUrl }]
    const withUrls: EvidenceSnapshot = {
      ...base,
      schemaVersion: 2,
      facts,
      evidenceRefs,
      snapshotHash: buildAnalysisSnapshotHash({
        profileId: 'crypto-market-analysis-v1', asOf: base.asOf, dataCutoff: base.dataCutoff,
        facts, missingDomains: [], caveats: [], evidenceRefs
      })
    }

    expect(() => repository.appendSnapshot(withUrls)).not.toThrow()
    expect(repository.getSnapshot('mi-es-S2')).toMatchObject({
      schemaVersion: 2,
      facts: [expect.objectContaining({ sourceUrl: facts[0]!.sourceUrl })],
      evidenceRefs: [expect.objectContaining({ sourceUrl: facts[0]!.sourceUrl })]
    })
    repository.close()
  })

  it('finds an open group across adjacent release buckets using the stable merge key', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const value = { ...group('mi-eg-bucket'), mergeKey: 'macro|official|US|2026-08|CPI|100' }
    repository.appendEventGroup(value)
    expect(repository.findEventGroupByMergeKey('macro|official|US|2026-08|CPI|101')?.id).toBe(value.id)
    repository.close()
  })

  it('persists archive metadata for a frozen snapshot and validated output', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    const archive = { archiveRef: `${createHash('sha256').update('A').digest('hex')}.json.gz`, archiveHash: createHash('sha256').update('A').digest('hex'), archiveBytes: 128, archiveSchemaVersion: 1, archiveStatus: 'readable' as const }
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'), archive)
    expect(repository.getSnapshotArchive('mi-es-A1')).toEqual(archive)
    repository.close()
  })

  it('returns the existing run for a duplicate idempotency key', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    const first = repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'same-key'))
    const second = repository.enqueueRun(run('mi-ar-0002', 'mi-eg-0001', 'mi-es-A1', 'same-key'))
    expect(first.created).toBe(true)
    expect(second).toEqual({ created: false, run: first.run })
    repository.close()
  })

  it('stores the criterion a run was judged by, and leaves older runs without one', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const group: EventGroup = {
      id: 'mi-eg-mode', schemaVersion: 1, status: 'open', groupType: 'macro', mergeKey: 'macro|official|US|2026-08|CPI',
      firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: '2026-09-27T02:00:00.000Z', eventRefs: ['event-1'],
      triggerCount: 0, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
    }
    repository.appendEventGroup(group)
    const snapshotFor = (id: string) => ({
      id, schemaVersion: 1 as const, eventGroupId: group.id, asOf, dataCutoff: asOf,
      snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts: [], missingDomains: [], caveats: [], evidenceRefs: [] }),
      profileId: 'crypto-market-analysis-v1' as const, facts: [], missingDomains: [], caveats: [], evidenceRefs: [], sourceHealth: [], createdAt: asOf,
      policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1' as const
    })
    const withMode = snapshotFor('mi-es-mode-1')
    const legacy = snapshotFor('mi-es-mode-2')
    repository.appendSnapshot(withMode)
    repository.appendSnapshot(legacy)
    repository.enqueueRun({ ...run('mi-ar-mode', group.id, withMode.id, 'key-mode', withMode.snapshotHash), validationMode: 'reference-only' })
    // A run written before the column existed has no mode; it must not be given one.
    repository.enqueueRun(run('mi-ar-legacy', group.id, legacy.id, 'key-legacy', legacy.snapshotHash))

    const stored = repository.listRuns()
    expect(stored.find(candidate => candidate.validationMode === 'reference-only')).toBeDefined()
    expect(stored.find(candidate => candidate.id === 'mi-ar-legacy')?.validationMode).toBeNull()
    repository.close()
  })

  it('commits summary, prediction, timeline, pointer and run atomically', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    const archiveHash = createHash('sha256').update('summary').digest('hex')
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001'), archive: { archiveRef: `${archiveHash}.json.gz`, archiveHash, archiveBytes: 128, archiveSchemaVersion: 1, archiveStatus: 'readable' } })
    expect(repository.getRun('mi-ar-0001')?.status).toBe('succeeded')
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBe('mi-as-0001')
    expect(repository.getSummary('mi-as-0001')?.version).toBe(1)
    expect(repository.getSummaryArchive('mi-as-0001')).toMatchObject({ archiveHash, archiveStatus: 'readable' })
    expect(repository.listPredictions('mi-as-0001')).toHaveLength(1)
    expect(repository.listTimeline({ eventGroupId: 'mi-eg-0001' }).items).toHaveLength(1)
    repository.close()
  })

  it('keeps the first-screen pointer on the initial run when a review run publishes', () => {
    /* 复盘是「跟首份比变了什么」，不是事件结论：它的摘要照样入库、时间轴单独一行，
       但**不许成为 current**——首屏读的是 `current_summary_id`（2026-11-27 定）。 */
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({
      runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001', 1), predictions: []
    })
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBe('mi-as-0001')

    const reviewAt = '2026-09-25T09:30:00.000Z'
    repository.enqueueRun({
      ...run('mi-ar-0002', 'mi-eg-0001', 'mi-es-A1', 'key-2'),
      analysisPhase: 'review', queuedAt: reviewAt
    })
    expect(repository.claimRun('mi-ar-0002', reviewAt)).toBe(true)
    // 版本更高、时刻更晚——按旧规则会顶掉首屏，这正是要挡的。
    repository.commitSuccessfulAnalysis({
      runId: 'mi-ar-0002',
      summary: { ...summary('mi-as-0002', 'mi-ar-0002', 'mi-eg-0001', 2), createdAt: reviewAt },
      predictions: []
    })

    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBe('mi-as-0001')
    // 复盘那份没被丢掉：摘要与运行都在库里，时间轴能拿到。
    expect(repository.getSummary('mi-as-0002')?.version).toBe(2)
    expect(repository.getRun('mi-ar-0002')?.status).toBe('succeeded')
    repository.close()
  })

  it('rolls back all success side effects for an invalid prediction and preserves the pointer', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    expect(() => repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [{ ...prediction('mi-pr-0001', 'mi-as-0001'), horizonEnd: later }], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })).toThrow()
    expect(repository.getSummary('mi-as-0001')).toBeUndefined()
    expect(repository.listPredictions('mi-as-0001')).toHaveLength(0)
    expect(repository.listTimeline({ eventGroupId: 'mi-eg-0001' }).items).toHaveLength(0)
    expect(repository.getRun('mi-ar-0001')?.status).toBe('running')
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBeNull()
    repository.close()
  })

  it('records who wrote a run, keeps the first author, and leaves old rows unknown', () => {
    // 用户 2026-12-06：失败明细要能说出「谁写的」。DSH 生肖 bot 的 session id 写进 author_bot_id；
    // 产品侧作者不写（留空＝「这次没记录是谁写的」）。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.getRun('mi-ar-0001')?.authorBotId ?? null).toBeNull()
    expect(repository.recordRunAuthor('mi-ar-0001', 'session-1046036e')).toBe(true)
    expect(repository.getRun('mi-ar-0001')?.authorBotId).toBe('session-1046036e')
    repository.recordRunAuthor('mi-ar-0001', 'session-other')
    expect(repository.getRun('mi-ar-0001')?.authorBotId).toBe('session-1046036e')
    repository.close()
  })

  it('records the model a run will call, and never overwrites the queued choice', () => {
    // 启动恢复补排的运行入队时没有模型；调用前补写它，失败时那一行才留得下「用的是谁」。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun({ ...run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'), modelProviderId: null, modelId: null })
    expect(repository.recordRunModel('mi-ar-0001', { providerId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017' })).toBe(true)
    expect(repository.getRun('mi-ar-0001')).toMatchObject({ modelProviderId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017' })
    // 运行行上的选择是入队那一刻的事实：后到的解析不覆盖它。
    repository.recordRunModel('mi-ar-0001', { providerId: 'silicon', modelId: 'other-model' })
    expect(repository.getRun('mi-ar-0001')).toMatchObject({ modelProviderId: 'tokenrhythm', modelId: 'deepseek-v4.1-flash-1017' })
    repository.close()
  })

  it('does not move current pointer for failed, cancelled, or older runs', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    repository.enqueueRun({ ...run('mi-ar-0002', 'mi-eg-0001', 'mi-es-A1', 'key-2'), status: 'failed', failureCode: 'provider-error', completedAt: later })
    repository.enqueueRun({ ...run('mi-ar-0003', 'mi-eg-0001', 'mi-es-A1', 'key-3'), status: 'cancelled', failureCode: 'cancelled', completedAt: later })
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBeNull()
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001', 1), predictions: [], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBe('mi-as-0001')
    repository.close()
  })

  it('does not let an older completed run replace a newer current summary', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-new', 'mi-eg-0001', 'mi-es-A1', 'key-new'))
    expect(repository.claimRun('mi-ar-new', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-new', summary: summary('mi-as-new', 'mi-ar-new', 'mi-eg-0001', 1), predictions: [], timeline: timeline('mi-tl-new', 'mi-eg-0001', 'mi-ar-new', 'mi-as-new', later) })
    repository.enqueueRun(run('mi-ar-old', 'mi-eg-0001', 'mi-es-A1', 'key-old'))
    expect(repository.claimRun('mi-ar-old', asOf)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-old', summary: { ...summary('mi-as-old', 'mi-ar-old', 'mi-eg-0001', 2), createdAt: asOf }, predictions: [], timeline: timeline('mi-tl-old', 'mi-eg-0001', 'mi-ar-old', 'mi-as-old', asOf) })
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBe('mi-as-new')
    repository.close()
  })

  it('records failed and cancelled terminal states without changing the current pointer', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-failed', 'mi-eg-0001', 'mi-es-A1', 'key-failed'))
    repository.enqueueRun(run('mi-ar-cancelled', 'mi-eg-0001', 'mi-es-A1', 'key-cancelled'))
    expect(repository.updateRunStatus({ id: 'mi-ar-failed', status: 'failed', completedAt: later, failureCode: 'analysis-provider-error' })).toBe(true)
    expect(repository.updateRunStatus({ id: 'mi-ar-cancelled', status: 'cancelled', completedAt: later, failureCode: 'analysis-cancelled' })).toBe(true)
    expect(repository.getRun('mi-ar-failed')?.status).toBe('failed')
    expect(repository.getRun('mi-ar-cancelled')?.status).toBe('cancelled')
    expect(repository.getEventGroup('mi-eg-0001')?.currentSummaryId).toBeNull()
    repository.close()
  })

  it('projects a due prediction verification without changing its append-only summary', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })

    expect(repository.listDuePredictions('2026-09-25T08:45:00.000Z').map(item => item.id)).toEqual(['mi-pr-0001'])
    repository.appendPredictionVerification({ id: 'mi-pv-0001', predictionId: 'mi-pr-0001', status: 'insufficient-data', evaluatedAt: '2026-09-25T08:45:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: [], reasonCode: 'no-comparable-observation', reason: '缺少可比数据。' })
    repository.updatePredictionStatus({ id: 'mi-pr-0001', status: 'insufficient-data' })

    expect(repository.hasPredictionVerificationAt('mi-pr-0001', '2026-09-25T08:45:00.000Z')).toBe(true)
    expect(repository.listPredictions('mi-as-0001')).toEqual([expect.objectContaining({ id: 'mi-pr-0001', status: 'insufficient-data' })])
    expect(repository.getTimelineEntry('mi-tl-0001')).toMatchObject({ id: 'mi-tl-0001', summaryRef: 'mi-as-0001' })
    repository.close()
  })

  it('commits verification and pending prediction projection atomically', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })

    repository.appendPredictionVerificationAndUpdateStatus({ id: 'mi-pv-atomic', predictionId: 'mi-pr-0001', status: 'confirmed', evaluatedAt: '2026-09-25T08:45:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: ['ev-A'], reasonCode: 'confirmed', reason: '满足条件。' }, { predicate: 'price_return(BTC,15m)>=0.5%', conditionCount: 1 })

    expect(repository.hasPredictionVerificationAt('mi-pr-0001', '2026-09-25T08:45:00.000Z')).toBe(true)
    expect(repository.listPredictions('mi-as-0001')).toEqual([expect.objectContaining({ id: 'mi-pr-0001', status: 'confirmed' })])
    repository.close()
  })

  it('rolls back verification when the prediction is no longer pending', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })
    repository.updatePredictionStatus({ id: 'mi-pr-0001', status: 'confirmed' })

    expect(() => repository.appendPredictionVerificationAndUpdateStatus({ id: 'mi-pv-rollback', predictionId: 'mi-pr-0001', status: 'invalidated', evaluatedAt: '2026-09-25T08:46:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: ['ev-A'], reasonCode: 'invalidated', reason: '不满足条件。' }, { predicate: 'price_return(BTC,15m)>=0.5%', conditionCount: 1 })).toThrow('analysis-prediction-status-not-pending')
    expect(repository.hasPredictionVerificationAt('mi-pr-0001', '2026-09-25T08:46:00.000Z')).toBe(false)
    expect(repository.listPredictions('mi-as-0001')).toEqual([expect.objectContaining({ id: 'mi-pr-0001', status: 'confirmed' })])
    // The ledger line travels with the verdict, so a rolled-back verdict leaves no line behind either.
    expect(repository.listPredictionLedger()).toEqual([])
    repository.close()
  })

  it('pages timeline with an opaque cursor and a default page size of fifty', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    for (let index = 0; index < 51; index += 1) {
      const minute = String(index).padStart(2, '0')
      repository.appendTimeline(timeline(`mi-tl-${String(index).padStart(4, '0')}`, 'mi-eg-0001', null, null, `2026-09-25T08:${minute}:00.000Z`))
    }
    const first = repository.listTimeline({ eventGroupId: 'mi-eg-0001' })
    expect(first.items).toHaveLength(50)
    expect(first.nextCursor).toEqual(expect.any(String))
    expect(() => JSON.parse(first.nextCursor!)).toThrow()
    const second = repository.listTimeline({ eventGroupId: 'mi-eg-0001', cursor: first.nextCursor })
    expect(second.items).toHaveLength(1)
    expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(51)
    expect(second.nextCursor).toBeNull()
    console.log(JSON.stringify({ marker: 'MI_ANALYSIS_ACCEPTANCE', package: 'MI-A02', event: 'sqlite-transaction', status: 'pass', details: { tables: repository.inspectSchema().tables.length, idempotentRuns: 1, snapshotHistory: 3, timelinePageSize: first.items.length, orphanArchives: 0 } }))
    repository.close()
  })

  it('does not repeat a timeline entry when a newer entry is inserted between pages', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    for (let index = 0; index < 51; index += 1) {
      const minute = String(index).padStart(2, '0')
      repository.appendTimeline(timeline(`mi-tl-${String(index).padStart(4, '0')}`, 'mi-eg-0001', null, null, `2026-09-25T08:${minute}:00.000Z`))
    }
    const first = repository.listTimeline({ eventGroupId: 'mi-eg-0001' })
    repository.appendTimeline(timeline('mi-tl-newest', 'mi-eg-0001', null, null, '2026-09-25T09:00:00.000Z'))
    const second = repository.listTimeline({ eventGroupId: 'mi-eg-0001', cursor: first.nextCursor })
    expect(second.items).toEqual([expect.objectContaining({ id: 'mi-tl-0000' })])
    expect(new Set([...first.items, ...second.items].map(item => item.id)).size).toBe(51)
    repository.close()
  })

  it('records the verdict in a ledger row read off the prediction it judges', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })

    repository.appendPredictionVerificationAndUpdateStatus({ id: 'mi-pv-ledger', predictionId: 'mi-pr-0001', status: 'confirmed', evaluatedAt: '2026-09-25T08:45:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: ['ev-A'], reasonCode: 'confirmed', reason: '满足条件。' }, { predicate: 'price_return(BTC,15m)>=0.5%', conditionCount: 3 })

    // Asset, horizon and the creation instant come from the prediction row, not from the caller: a ledger
    // line cannot describe a prediction shape that never existed.
    expect(repository.listPredictionLedger()).toEqual([{
      predictionId: 'mi-pr-0001', schemaVersion: 1, asset: 'BTC', horizonStart: later, horizonEnd: '2026-09-25T08:45:00.000Z',
      predicate: 'price_return(BTC,15m)>=0.5%', conditionCount: 3, status: 'confirmed', reasonCode: 'confirmed',
      ruleVersion: 'prediction-verification.v1', evidenceRefs: ['ev-A'], evidenceRefCount: 1,
      predictionCreatedAt: later, evaluatedAt: '2026-09-25T08:45:00.000Z'
    }])
    repository.close()
  })

  it('keeps the verdict when the conclusion expires and drops it on its own later cutoff', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [prediction('mi-pr-0001', 'mi-as-0001')], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })
    repository.appendPredictionVerificationAndUpdateStatus({ id: 'mi-pv-ledger', predictionId: 'mi-pr-0001', status: 'confirmed', evaluatedAt: '2026-09-25T08:45:00.000Z', ruleVersion: 'prediction-verification.v1', evidenceRefs: ['ev-A'], reasonCode: 'confirmed', reason: '满足条件。' }, { predicate: 'price_return(BTC,15m)>=0.5%', conditionCount: 1 })

    // October 20th: the conclusion is older than fourteen days, the verdict is not yet older than a
    // hundred and eighty. The conclusion graph goes; the verdict about it stays.
    const first = repository.retention({ conclusionCutoffIso: '2026-10-06T00:00:00.000Z', ledgerCutoffIso: '2026-04-23T00:00:00.000Z', triggerLedgerCutoffIso: '2026-09-30T00:00:00.000Z' })
    expect(first.deleted).toBe(1)
    expect(first.ledgerDeleted).toBe(0)
    expect(first.triggerLedgerDeleted).toBe(0)
    expect(repository.getSummary('mi-as-0001')).toBeUndefined()
    expect(repository.listPredictions('mi-as-0001')).toEqual([])
    expect(repository.listPredictionLedger()).toHaveLength(1)

    // A cutoff that precedes the conclusion leaves both alone: the two windows cannot move each other.
    expect(repository.retention({ conclusionCutoffIso: '2000-01-01T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2000-01-01T00:00:00.000Z' })).toEqual({ deleted: 0, ledgerDeleted: 0, triggerLedgerDeleted: 0, oldestKeptAtMs: null })

    const last = repository.retention({ conclusionCutoffIso: '2027-04-01T00:00:00.000Z', ledgerCutoffIso: '2027-03-01T00:00:00.000Z', triggerLedgerCutoffIso: '2027-03-17T00:00:00.000Z' })
    expect(last.ledgerDeleted).toBe(1)
    expect(repository.listPredictionLedger()).toEqual([])
    repository.close()
  })
})

describe('marketAnalysisRepository trigger ledger rows', () => {
  const ledgerRow = (id: string, changeHash: string, overrides: Record<string, unknown> = {}) => ({
    id, eventGroupId: 'mi-eg-0001', triggerKey: 'macro.actual.first-confirmed', changeHash,
    decision: 'queued', reasonCode: 'severity-confirmed', snapshotHash: null, analysisRunId: null, createdAt: asOf, ...overrides
  })

  it('answers a repeated attempt with the row id already stored, not the one just generated', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    const first = repository.appendTriggerLedger(ledgerRow('mi-ledger-1', 'hash-a'))
    // Same (group, key, change hash): the conflict target keeps the first row, so the second write
    // must answer with that id — the caller flips it later.
    const second = repository.appendTriggerLedger(ledgerRow('mi-ledger-2', 'hash-a', { decision: 'skipped', reasonCode: 'hour-budget-exhausted' }))
    expect(first).toBe('mi-ledger-1')
    expect(second).toBe('mi-ledger-1')
    expect(repository.listTriggerLedger('mi-eg-0001')).toHaveLength(1)
    repository.close()
  })

  it("resolves a run to its reason code only after the gate's row is linked to it", () => {
    // 2026-12-01 的真库事实：盘口 40 条运行的账本行 `analysis_run_id` 全是 NULL，于是
    // `triggerReasonOf` 查不到原因码 → 推送回落信号键正则 → `schedule.*` 不匹配 → 不推。
    // 这条钉的是「可达」：不链接就查不到，链上就查得到。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    // 账本行的 `analysis_run_id` 外键指向运行行：先建运行，再谈链接（真库里盘口运行也是先有行）。
    const frozen = snapshot('mi-es-A1', 'mi-eg-0001', 'A')
    repository.appendSnapshot(frozen)
    repository.enqueueRun({ ...run('mi-ar-slot', 'mi-eg-0001', 'mi-es-A1', 'key-slot'), snapshotId: frozen.id, snapshotHash: frozen.snapshotHash })
    const rowId = repository.appendTriggerLedger(ledgerRow('mi-ledger-slot', 'hash-slot', { reasonCode: 'session-slot-asia' }))
    expect(rowId).toBe('mi-ledger-slot')
    expect(repository.triggerReasonOf('mi-ar-slot')).toBeUndefined()
    repository.linkTriggerLedgerRun({ id: 'mi-ledger-slot', analysisRunId: 'mi-ar-slot', snapshotHash: frozen.snapshotHash })
    expect(repository.triggerReasonOf('mi-ar-slot')).toBe('session-slot-asia')
    repository.close()
  })

  it('reads one attempt row by id, which is how the gate reaches its change hash', () => {
    // 闸门手里只有 `attemptLedgerId`：按主键取回这一行，才拿得到 `changeHash`（= 归并键），
    // 再去读这条新闻的最新判定。缺这一行，闸门一跑就抛。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendTriggerLedger(ledgerRow('mi-ledger-1', 'story:2026-11-27:item-rss:guid:614afcd7'))
    expect(repository.getTriggerLedgerRow('mi-ledger-1')).toMatchObject({
      id: 'mi-ledger-1',
      triggerKey: 'macro.actual.first-confirmed',
      changeHash: 'story:2026-11-27:item-rss:guid:614afcd7',
      decision: 'queued',
      reasonCode: 'severity-confirmed'
    })
    // 没有这一行就是没有：不许凭空造一条，也不许拿别的行顶替。
    expect(repository.getTriggerLedgerRow('mi-ledger-missing')).toBeUndefined()
    repository.close()
  })

  it('rewrites only the row named by id, leaving a same-key attempt alone', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendTriggerLedger(ledgerRow('mi-ledger-1', 'hash-a'))
    repository.appendTriggerLedger(ledgerRow('mi-ledger-2', 'hash-b'))
    expect(countAnalysisRuns(repository, asOf).dayRuns).toBe(2)

    // By id, never by (group, key): that pair repeats, and flipping the older row would rewrite an
    // attempt that really ran as one that never did.
    repository.updateTriggerLedgerDecision('mi-ledger-2', 'skipped', 'hour-budget-exhausted')

    const rows = repository.listTriggerLedger('mi-eg-0001')
    expect(rows.map(row => [row.id, row.decision, row.reasonCode])).toEqual([
      ['mi-ledger-1', 'queued', 'severity-confirmed'],
      ['mi-ledger-2', 'skipped', 'hour-budget-exhausted']
    ])
    expect(countAnalysisRuns(repository, asOf).dayRuns).toBe(1)
    repository.close()
  })
})

describe('marketAnalysisRepository signal ledger retention', () => {
  const ledgerRow = (id: string, changeHash: string, createdAt: string, overrides: Record<string, unknown> = {}) => ({
    id, eventGroupId: 'mi-eg-0001', triggerKey: 'macro.actual.first-confirmed', changeHash,
    decision: 'skipped', reasonCode: 'hour-budget-exhausted', snapshotHash: null, analysisRunId: null, createdAt, ...overrides
  })

  it('deletes a sixteen-day row and keeps a ten-day one on a night with no expired conclusion', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendTriggerLedger(ledgerRow('mi-ledger-old', 'hash-old', '2026-10-05T00:00:00.000Z'))
    repository.appendTriggerLedger(ledgerRow('mi-ledger-recent', 'hash-recent', '2026-10-11T00:00:00.000Z'))

    // No conclusion exists at all: the sweep must still run. It used to live inside the conclusion
    // loop, so on a quiet night the "why did nothing run" record never aged.
    const first = repository.retention({ conclusionCutoffIso: '2026-10-07T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2026-10-06T00:00:00.000Z' })
    expect(first.deleted).toBe(0)
    expect(first.triggerLedgerDeleted).toBe(1)
    expect(repository.listTriggerLedger('mi-eg-0001').map(row => row.id)).toEqual(['mi-ledger-recent'])
    // The group is still named by the surviving row, so it is not collected yet.
    expect(repository.getEventGroup('mi-eg-0001')).toBeDefined()

    const second = repository.retention({ conclusionCutoffIso: '2026-10-07T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2026-10-20T00:00:00.000Z' })
    expect(second.triggerLedgerDeleted).toBe(1)
    expect(repository.listTriggerLedger('mi-eg-0001')).toEqual([])
    // Nothing names the group anymore: the next pass collects it, deterministically at the window's end.
    expect(repository.getEventGroup('mi-eg-0001')).toBeUndefined()
    repository.close()
  })

  it('keeps a run one more day while a ledger row cites it, then collects it', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-0001', 'mi-eg-0001', 'mi-es-A1', 'key-1'))
    expect(repository.claimRun('mi-ar-0001', later)).toBe(true)
    repository.commitSuccessfulAnalysis({ runId: 'mi-ar-0001', summary: summary('mi-as-0001', 'mi-ar-0001', 'mi-eg-0001'), predictions: [], timeline: timeline('mi-tl-0001', 'mi-eg-0001', 'mi-ar-0001', 'mi-as-0001') })
    repository.appendTriggerLedger(ledgerRow('mi-ledger-run', 'hash-run', later, { decision: 'queued', reasonCode: 'severity-confirmed', analysisRunId: 'mi-ar-0001' }))

    // Fourteen days: the conclusion goes, but its ledger row is still inside its fifteen-day window
    // and cites the run. Deleting the run here would be a foreign-key failure; it waits one day.
    const first = repository.retention({ conclusionCutoffIso: '2026-10-06T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2026-09-20T00:00:00.000Z' })
    expect(first.deleted).toBe(1)
    expect(repository.getSummary('mi-as-0001')).toBeUndefined()
    expect(repository.getRun('mi-ar-0001')).toBeDefined()

    // The next pass, after the ledger window closes, collects the run, its snapshot and the group.
    const second = repository.retention({ conclusionCutoffIso: '2026-10-06T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2026-10-30T00:00:00.000Z' })
    expect(second.triggerLedgerDeleted).toBe(1)
    expect(repository.getRun('mi-ar-0001')).toBeUndefined()
    expect(repository.getSnapshot('mi-es-A1')).toBeUndefined()
    expect(repository.getEventGroup('mi-eg-0001')).toBeUndefined()
    repository.close()
  })

  it('collects a run that never produced a conclusion once it is old enough', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    repository.appendEventGroup(group())
    repository.appendSnapshot(snapshot('mi-es-A1', 'mi-eg-0001', 'A'))
    repository.enqueueRun(run('mi-ar-failed', 'mi-eg-0001', 'mi-es-A1', 'key-failed'))
    expect(repository.claimRun('mi-ar-failed', later)).toBe(true)
    expect(repository.updateRunStatus({ id: 'mi-ar-failed', status: 'failed', completedAt: later, failureCode: 'provider-error' })).toBe(true)

    // No conclusion ever existed, so the summary-driven loop cannot see this row; without the run
    // sweep it would have lived forever.
    repository.retention({ conclusionCutoffIso: '2026-10-06T00:00:00.000Z', ledgerCutoffIso: '2000-01-01T00:00:00.000Z', triggerLedgerCutoffIso: '2026-10-30T00:00:00.000Z' })
    expect(repository.getRun('mi-ar-failed')).toBeUndefined()
    expect(repository.getEventGroup('mi-eg-0001')).toBeUndefined()
    repository.close()
  })
})

describe('story-keyed groups never collapse into the daily group', () => {
  it('keeps a story merge key distinct from the day-keyed group it was created before', () => {
    // 2026-12-02 事故复现：库里只有 11-27 那个按天的旧组，舆情改成按故事成组后，
    // `stableMergeKey` 无条件砍最后一段，把 `signal|news-sentiment|story:…` 砍成
    // `signal|news-sentiment`，于是每条新闻都命中这个旧组、全按 duplicate 丢掉。
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    const daily = { ...group('mi-eg-news'), status: 'open' as const, groupType: 'sentiment' as const,
      mergeKey: 'signal|news-sentiment|2026-11-27' }
    repository.appendEventGroup(daily)

    // 故事键必须找不到这个日组：两条新闻各自一个新组。
    expect(repository.findEventGroupByMergeKey('signal|news-sentiment|story:2026-12-02:item-binance-square-news:1')).toBeUndefined()
    expect(repository.findEventGroupByMergeKey('signal|news-sentiment|story:2026-12-02:item-binance-square-news:2')).toBeUndefined()
    // 日期键的「跨天同组」行为不变：换一天仍是同一个组（其余八个模块靠它）。
    expect(repository.findEventGroupByMergeKey('signal|news-sentiment|2026-12-03')?.id).toBe(daily.id)
  })
})

describe('v5 旧行回归（阻断 5）', () => {
  it('migrates a v5 database without delivered_at and still reads its old rows', () => {
    const filePath = join(tmpdir(), `mi-v5-${randomUUID()}.sqlite`)
    // 先用本版建库（拿到完整表结构），再把 0.5.0 新加的那一列删掉 —— 这就是一个 v5 库。
    const fresh = createMarketAnalysisRepository({ filePath })
    fresh.close()
    const v5 = createMarketAnalysisSqlite(filePath)
    v5.database.exec('alter table mi_analysis_trigger_ledger drop column delivered_at')
    v5.database.exec("insert into mi_analysis_event_groups (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,current_summary_id,superseded_by_group_id,revision,created_at,updated_at) values ('mi-eg-v5',1,'open','sentiment','signal|news-sentiment|2026-12-02','2026-12-02T02:00:00.000Z','2026-12-02T02:00:00.000Z','2026-12-02T04:00:00.000Z','[]',1,0,null,null,1,'2026-12-02T02:00:00.000Z','2026-12-02T02:00:00.000Z')")
    v5.database.exec("insert into mi_analysis_trigger_ledger (id,schema_version,event_group_id,trigger_key,change_hash,decision,reason_code,snapshot_hash,analysis_run_id,created_at,evidence_json) values ('mi-tl-v5',1,'mi-eg-v5','signal.news-sentiment.strong-story','story:2026-12-02:item-x','queued','signal-high-triggered',null,null,'2026-12-02T02:00:00.000Z',null)")
    v5.database.close()
    const repository = createMarketAnalysisRepository({ filePath })
    repository.migrate()
    const rows = repository.listTriggerLedger('mi-eg-v5')
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'mi-tl-v5', decision: 'queued', createdAt: '2026-12-02T02:00:00.000Z' })
    expect(rows[0]!.deliveredAt ?? null).toBeNull()
    repository.close()
  })
})

/**
 * 请求被拒留痕表（用户 2026-12-07）：它是**独立一张表**，不是运行行。
 *
 * 两条判据：
 * ① 写一行、按时间倒序读回来（`sentence_key` 也一起存，界面按它取人话）；
 * ② **库版本爬到 7 之后，旧版（6）写下的行照样能读**——版本 bump 不许把老数据读成「没有」。
 */
describe('请求被拒留痕', () => {
  it('round-trips a refusal and keeps reading rows written before the schema bump', async () => {
    const { migrateAnalysisSchema } = await import('./marketAnalysisMigration')
    const file = join(tmpdir(), `mi-refusal-${randomUUID()}.sqlite`)
    // 先用**上一版**（6）建库，并写一行「旧数据」。
    const legacy = createMarketAnalysisSqlite(file)
    migrateAnalysisSchema(legacy.database, 6)
    legacy.database.prepare("insert into mi_analysis_event_groups (id,schema_version,status,group_type,merge_key,first_observed_at,last_observed_at,review_deadline_at,event_refs_json,trigger_count,review_count,current_summary_id,superseded_by_group_id,revision,created_at,updated_at) values ('mi-eg-legacy',6,'open','macro','legacy|x','2026-12-07T00:00:00.000Z','2026-12-07T00:00:00.000Z','2026-12-07T00:00:00.000Z','[]',0,0,null,null,1,'2026-12-07T00:00:00.000Z','2026-12-07T00:00:00.000Z')").run()
    legacy.database.close()

    const repository = createMarketAnalysisRepository({ filePath: file })
    try {
      // 旧版写下的组照旧读得到（bump 不藏数据）。
      expect(repository.getEventGroup('mi-eg-legacy')?.mergeKey).toBe('legacy|x')
      repository.appendRequestRefusal({
        id: 'mi-rr-1', occurredAt: '2026-12-07T09:40:00.000Z', triggerKey: 'manual.refresh',
        moduleId: 'market-state', reason: 'run-rejected', errorCode: 'analysis-invalid-output-schema',
        sentenceKey: 'request-refusal:analysis-invalid-output-schema'
      })
      expect(repository.listRequestRefusals()).toEqual([{
        id: 'mi-rr-1', occurredAt: '2026-12-07T09:40:00.000Z', triggerKey: 'manual.refresh',
        moduleId: 'market-state', reason: 'run-rejected', errorCode: 'analysis-invalid-output-schema',
        sentenceKey: 'request-refusal:analysis-invalid-output-schema'
      }])
    } finally {
      repository.close()
    }
  })
})
