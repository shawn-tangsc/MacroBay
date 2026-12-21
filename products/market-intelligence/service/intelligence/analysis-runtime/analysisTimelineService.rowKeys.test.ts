import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { AnalysisRun, EvidenceSnapshot, EventGroup, TimelineEntry } from '@capabilities/briefing/browser'
import { buildAnalysisSnapshotHash } from '@platform/ai/analysis-run/freeze/hash'
import { createAnalysisTimelineService } from '../analysisTimelineService'
import { createMarketAnalysisRepository } from '../../../store/marketAnalysisRepository'
import { marketAnalysisTimelineEntryFields } from '@platform/ai/analysis-run/read/marketAnalysisTimelineEntryFields'
import { sanitizePage } from '../../../desktop/shared/ipc/marketAnalysisTimelineSanitizers'

/**
 * 时间轴行的键集只有一份（`marketAnalysisTimelineEntryFields`），这条守卫把**真行投影**和它比对
 * 集合相等——行的投影在服务侧、行的校验在渲染侧，两处各写一份的下场是整页 `sanitizePage` 失败、
 * 列表画成「读取失败」。
 *
 * 有的键只在特定行上出现（`moduleId` / `triggerKey` 只有挂着运行的行才有），所以取两份真投影的
 * **并集**与键表比：一份挂运行（有模块与该次触发键），一份不挂运行（这两键缺席）。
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

function run(id: string, eventGroupId: string, snapshotId: string): AnalysisRun {
  return {
    id, schemaVersion: 1, analysisKind: 'market', moduleId: 'market-state', eventGroupId,
    snapshotId, snapshotHash: snapshot(eventGroupId).snapshotHash, analysisPhase: 'initial',
    triggerKey: 'signal.market-state.sharp-move-btc', idempotencyKey: `key-${id}`, status: 'queued', attempt: 1,
    retryOfRunId: null, modelProviderId: 'p', modelId: 'm', policyVersion: 'policy', promptVersion: 'prompt',
    skillVersion: 'skill', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null,
    failureDetailCode: null, validationMode: null, queuedAt: asOf, startedAt: null, completedAt: null
  }
}

function entry(id: string, eventGroupId: string, analysisRunId: string | null): TimelineEntry {
  return {
    id, schemaVersion: 1, eventGroupId, analysisRunId, kind: 'analysis', status: 'published',
    occurredAt: asOf, summaryRef: null, safeTitle: '市场分析已生成', safeExcerpt: null, version: 1
  }
}

describe('analysis timeline row keys', () => {
  it('keeps the row projection and the one key table equal, in both directions', () => {
    const repository = createMarketAnalysisRepository({ filePath: ':memory:' })
    try {
      const withRun = 'mi-eg-run'
      const withoutRun = 'mi-eg-plain'
      for (const [id, hasRun] of [[withRun, true], [withoutRun, false]] as const) {
        repository.appendEventGroup(group(id))
        repository.appendSnapshot(snapshot(id))
        if (hasRun) repository.enqueueRun(run('mi-ar-1', id, snapshot(id).id))
        repository.appendTimeline(entry(`mi-tl-${id}`, id, hasRun ? 'mi-ar-1' : null))
      }
      const service = createAnalysisTimelineService({ repository, timeZone: () => 'Asia/Shanghai' })
      const items = service.listTimeline({ limit: 50 }).items

      const union = [...new Set(items.flatMap(item => Object.keys(item)))].sort()
      const expected = [...marketAnalysisTimelineEntryFields.required, ...marketAnalysisTimelineEntryFields.optional].sort()
      /**
       * **投影 ⊆ 键表**是硬方向：服务端多写一个键而键表没登记，`sanitizePage` 会把整页判死，
       * 界面只剩「读取失败」（2026-12-07 16:0x 的回归就是这个形状：`narrativeSections` /
       * `narrativeConfidence` 已进投影，键表没跟上）。
       *
       * 反方向（键表里的可选键这一批投影没出现）不再要求相等：有些键是**有内容才写**的
       * （四段正文只在摘要有 `sessionNarrative` 时才出现），本用例的夹具没有摘要，
       * 拿「这一批没出现」当成「键表多登记」会逼着人删掉正确的键。必选键仍必须都出现。
       */
      for (const key of union) expect(expected, `投影里的 ${key} 没登记进键表`).toContain(key)
      for (const key of marketAnalysisTimelineEntryFields.required) expect(union, `必选键 ${key} 投影里没有`).toContain(key)
      // 每一行本身都必须是键表的子集，且整页校验必须能吃下真投影（漏登记一个键这里就红）。
      for (const item of items) for (const key of Object.keys(item)) expect(expected).toContain(key)
      expect(sanitizePage({ schemaVersion: 1, items, nextCursor: null })).toBeDefined()
    } finally {
      repository.close()
    }
  })
})
