import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type {
  AnalysisRun, EvidenceSnapshot, EventGroup, TimelineEntry
} from '../../../contracts/marketAnalysisContracts'
import { marketAnalysisChangeViewFields } from '../../../contracts/marketAnalysisChangeViewFields'
import { sanitizeDetail } from '../../../desktop/shared/ipc/marketAnalysisTimelineSanitizers'
import { buildAnalysisSnapshotHash } from './analysisHash'
import { createAnalysisTimelineService } from './analysisTimelineService'
import { createMarketAnalysisRepository } from '../store/marketAnalysisRepository'

/**
 * 「本次变更」这一段：服务端投影的键集必须与渲染端允许的键集**集合相等**。
 *
 * 这一段原来两侧各抄一份（服务端 7 个键逐字段拼、渲染端「必填 5 + 可选 3」）。服务端给变更条目
 * 多一个键、渲染端精确键集没跟上，`sanitizeDetail` 就返回 undefined——整条详情读不出，与
 * `predictions`、`moduleId` 那几次同一个形状。所以键表收成一份、两侧同读。
 *
 * 守卫用真仓库：建组 → 两份快照（第二份改了一个读数，于是有真正的变更记录）→ 运行 → 时间轴行，
 * 拿服务端**真投影**去比键表、再喂给渲染端。
 */
const first = '2026-11-30T07:00:00.000Z'
const second = '2026-11-30T08:00:00.000Z'
const itemId = 'item-rss:guid:news-1'

function group(id: string): EventGroup {
  return {
    id, schemaVersion: 1, status: 'monitoring', groupType: 'macro', mergeKey: `US.CPI|${id}`,
    firstObservedAt: first, lastObservedAt: second, reviewDeadlineAt: '2026-11-30T09:00:00.000Z',
    eventRefs: [itemId], triggerCount: 2, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 2, createdAt: first, updatedAt: second
  }
}

function snapshot(eventGroupId: string, id: string, asOf: string, factValue: string): EvidenceSnapshot {
  const facts = [{
    factId: 'fact-A', domain: 'macro' as const, subject: 'US.CPI', metric: 'actual', value: factValue, unit: 'percent',
    sourceId: 'source-fed', sourceLabel: '官方', observedAt: asOf, asOf, freshness: 'fresh' as const,
    confidence: 1, comparability: 'comparable' as const, evidenceRefId: 'ev-A'
  }]
  const evidenceRefs = [{
    evidenceRefId: 'ev-A', sourceId: 'source-fed', sourceLabel: '官方', itemId, occurredAt: asOf,
    publishedAt: asOf, detectedAt: asOf, computedAt: null, visibleAt: asOf,
    excerptHash: createHash('sha256').update('ev-A').digest('hex')
  }]
  return {
    id, schemaVersion: 1, eventGroupId, asOf, dataCutoff: asOf,
    snapshotHash: buildAnalysisSnapshotHash({ profileId: 'crypto-market-analysis-v1', asOf, dataCutoff: asOf, facts, missingDomains: [], caveats: [], evidenceRefs }),
    profileId: 'crypto-market-analysis-v1', facts, missingDomains: [], caveats: [], evidenceRefs,
    sourceHealth: [{ sourceId: 'source-fed', status: 'healthy' as const, asOf }], createdAt: asOf,
    policyVersion: 'cryptoMarketAnalysisTriggerPolicy.v1'
  }
}

function run(id: string, eventGroupId: string, snapshotId: string, snapshotHash: string): AnalysisRun {
  return {
    id, schemaVersion: 1, analysisKind: 'market', moduleId: null, eventGroupId,
    snapshotId, snapshotHash, analysisPhase: 'review',
    triggerKey: 'manual.request', idempotencyKey: `key-${id}`, status: 'failed', attempt: 1,
    retryOfRunId: null, modelProviderId: 'p', modelId: 'm', policyVersion: 'policy', promptVersion: 'prompt',
    skillVersion: 'skill', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
    failureDetailCode: null, validationMode: null, queuedAt: second, startedAt: null, completedAt: second
  }
}

function entry(eventGroupId: string, analysisRunId: string): TimelineEntry {
  return {
    // `summaryRef: null` 走失败那一档：详情只剩运行这半，正好只验「变更」这一段。
    id: 'mi-tl-change', schemaVersion: 1, eventGroupId, analysisRunId, kind: 'analysis', status: 'published',
    occurredAt: second, summaryRef: null, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1
  }
}

function realProjection() {
  const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
  const eventGroupId = 'mi-eg-change'
  repository.appendEventGroup(group(eventGroupId))
  repository.appendSnapshot(snapshot(eventGroupId, 'mi-es-1', first, '3.2'))
  const later = snapshot(eventGroupId, 'mi-es-2', second, '3.4')
  repository.appendSnapshot(later)
  repository.enqueueRun(run('mi-ar-change', eventGroupId, later.id, later.snapshotHash))
  repository.appendTimeline(entry(eventGroupId, 'mi-ar-change'))
  const service = createAnalysisTimelineService({ repository, timeZone: () => 'Asia/Shanghai' })
  return { service, run: service.getAnalysisRun('mi-ar-change'), entry: service.getTimelineEntry('mi-tl-change') }
}

describe('change view keys', () => {
  it('keeps the server projection and the renderer key table equal, in both directions', () => {
    const { run } = realProjection()
    const change = run.change
    expect(change).not.toBeNull()
    expect(Object.keys(change!).sort()).toEqual([...marketAnalysisChangeViewFields.viewWrittenKeys].sort())
    expect(change!.facts).toHaveLength(1)
    expect(Object.keys(change!.facts[0]!).sort()).toEqual([...marketAnalysisChangeViewFields.factWrittenKeys].sort())
  })

  it('lets the renderer read a detail carrying the real change projection', () => {
    const { run, entry: realEntry } = realProjection()
    const detail = sanitizeDetail(realEntry, run, null, [])
    expect(detail).toBeDefined()
    // 变更真的被解析出来了：这条事实是 changed，前值/现值都在。
    expect(detail?.detail.run.change?.facts).toHaveLength(1)
    expect(detail?.detail.run.change?.facts[0]).toMatchObject({ kind: 'changed', previousValue: '3.2', value: '3.4' })
  })
})
