import { describe, expect, it } from 'vitest'

import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { createSourceCatalog } from '@capabilities/data-sources/browser'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import {
  createNewsInterpretationReader,
  latestSucceededNewsInterpretationRun,
  newsInterpretationRunLookup
} from './analysisNewsInterpretationRead'
import { readNewsAnalysisForItem, type NewsAnalysisReadDependencies } from './newsAnalysisDetailRead'

/**
 * #103（2026-12-26）：新信号入口建的新闻组 `eventRefs=[]`，旧读口只按 `eventRefs.includes(itemId)`
 * 找组 → 详情「已分析但尚未评分」一直读不到分析结果。这里钉住：
 * 1. 空 eventRefs + 快照 trigger.itemId + `item:<itemId>` mergeKey 的新组能读到判读；
 * 2. story 组（锚点是另一条）里非锚点条目按快照 trigger 认得到，同组别的条目运行不串；
 * 3. 旧 eventRefs 组继续兼容；mergeKey 锚（无 run）也能定位到组；
 * 4. 两个读口（detail read / AI 解读 reader）都修好，指纹失因不再误报 no-group。
 */

const asOf = '2026-12-26T06:54:57.435Z'
const ITEM = 'item-binance-square-news:402947783025540'
const OTHER = 'item-binance-square-news:402947999999999'

function groupOf(overrides: Readonly<Partial<EventGroup>> = {}): EventGroup {
  return {
    id: 'mi-eg-1', schemaVersion: 1, status: 'open', groupType: 'sentiment',
    mergeKey: 'signal|news-sentiment|item:item-binance-square-news:402947783025540',
    firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: asOf, eventRefs: [],
    triggerCount: 1, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf,
    ...overrides
  }
}

function runOf(overrides: Readonly<Partial<AnalysisRun>> = {}): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'news', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snap-hash',
    analysisPhase: 'initial', triggerKey: 'signal.news-sentiment.strong-story', idempotencyKey: 'key-1', status: 'succeeded', attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'p', promptVersion: 'v',
    skillVersion: 's', outputSchemaVersion: 1, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null,
    validationMode: null, queuedAt: asOf, startedAt: asOf, completedAt: asOf,
    ...overrides
  }
}

function snapshotOf(itemId: string, id = 'mi-es-1', eventGroupId = 'mi-eg-1'): EvidenceSnapshot {
  return {
    id, schemaVersion: 3, eventGroupId, asOf, dataCutoff: asOf, snapshotHash: 'snap-hash',
    profileId: 'crypto-market-analysis-v1',
    facts: [{ factId: `triggered-news:${itemId}`, domain: 'sentiment', subject: '', subjectLabel: 'Manta', metric: 'news-sentiment', evidenceRefId: `news:${itemId}` }],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: `news:${itemId}` }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'p',
    trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
  } as unknown as EvidenceSnapshot
}

function summaryOf(interpretationBody: Readonly<Record<string, unknown>>): AnalysisSummary {
  return {
    id: 'mi-as-1', schemaVersion: 3, analysisKind: 'news', analysisRunId: 'mi-ar-1', eventGroupId: 'mi-eg-1', version: 1,
    newsInterpretation: interpretationBody,
    conclusion: { direction: 'neutral', summary: 'x', change: '', causalChain: 'x', conditions: [] },
    evidenceRefs: [`news:${ITEM}`], createdAt: asOf
  } as unknown as AnalysisSummary
}

const interpretation = {
  analysisKind: 'news', schemaVersion: 1, id: 'mi-as-1', runId: 'mi-ar-1', itemId: ITEM, createdAt: asOf,
  what: { evidenceRefId: `news:${ITEM}`, actor: '', action: 'Manta 创始人称其项目被误解。', whyRelated: '影响 MANTA 市场情绪。', stance: 'neutral' as const },
  reading: { checks: [{ evidenceRefId: `news:${ITEM}`, effect: 'supports' as const, statement: '当条新闻本身为准' }], contradiction: false, verdict: 'supports' as const },
  outlook: { direction: 'neutral' as const, mechanism: '情绪面传导。', watchFor: [], invalidation: { refKind: 'instant' as const, at: asOf } },
  gaps: []
}

describe('#103 新信号组（eventRefs=[]）按 item 读判读', () => {
  it('newsInterpretationRunLookup：空 eventRefs + item:<itemId> mergeKey + 快照 trigger.itemId 能定位组与运行', () => {
    const group = groupOf()
    const lookup = newsInterpretationRunLookup({
      listEventGroups: () => [group],
      listRuns: () => [runOf()],
      getSnapshot: () => snapshotOf(ITEM)
    }, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-1')
    expect(lookup.matchedRuns).toHaveLength(1)
    expect(lookup.matchedRuns[0]!.run.id).toBe('mi-ar-1')
    expect(latestSucceededNewsInterpretationRun({
      listEventGroups: () => [group],
      listRuns: () => [runOf()],
      getSnapshot: () => snapshotOf(ITEM)
    }, ITEM)?.run.id).toBe('mi-ar-1')
  })

  it('story 组（锚点是另一条）：非锚点条目按快照 trigger 认到组；同组别条目的运行不串', () => {
    const group = groupOf({ id: 'mi-eg-story', mergeKey: `signal|news-sentiment|story:2026-12-26:${ITEM}` })
    const anchorRun = runOf({ id: 'mi-ar-anchor', eventGroupId: group.id, snapshotId: 'mi-es-anchor' })
    const otherRun = runOf({ id: 'mi-ar-other', eventGroupId: group.id, snapshotId: 'mi-es-other' })
    const repo = {
      listEventGroups: () => [group],
      listRuns: () => [anchorRun, otherRun],
      getSnapshot: (id: string) => id === 'mi-es-anchor' ? snapshotOf(ITEM, 'mi-es-anchor', group.id) : snapshotOf(OTHER, 'mi-es-other', group.id)
    }
    const forAnchor = newsInterpretationRunLookup(repo, ITEM)
    expect(forAnchor.group?.id).toBe('mi-eg-story')
    expect(forAnchor.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-anchor'])
    const forOther = newsInterpretationRunLookup(repo, OTHER)
    expect(forOther.group?.id).toBe('mi-eg-story')
    expect(forOther.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-other'])
  })

  it('旧 eventRefs 组继续兼容；只有 mergeKey 锚的组（还没有 run）也能定位到组', () => {
    const legacy = groupOf({ id: 'mi-eg-old', eventRefs: [ITEM], mergeKey: `sentiment|${ITEM}` })
    const lookupLegacy = newsInterpretationRunLookup({
      listEventGroups: () => [legacy],
      listRuns: () => [runOf({ eventGroupId: legacy.id })],
      getSnapshot: () => snapshotOf(ITEM, 'mi-es-1', legacy.id)
    }, ITEM)
    expect(lookupLegacy.group?.id).toBe('mi-eg-old')
    expect(lookupLegacy.matchedRuns).toHaveLength(1)

    const anchoredOnly = newsInterpretationRunLookup({
      listEventGroups: () => [groupOf()],
      listRuns: () => [],
      getSnapshot: () => undefined
    }, ITEM)
    expect(anchoredOnly.group?.id).toBe('mi-eg-1')
    expect(anchoredOnly.matchedRuns).toEqual([])
  })

  it('readNewsAnalysisForItem：真实形状（空 eventRefs + trigger itemId + item mergeKey）读回 available 与投影', async () => {
    const deps: NewsAnalysisReadDependencies = {
      repository: {
        listEventGroups: () => [groupOf()],
        listRuns: () => [runOf()],
        getSnapshot: () => snapshotOf(ITEM),
        getSummaryForRun: () => summaryOf(interpretation)
      },
      judgementOf: () => ({ titleZh: 'Manta 创始人回应', audience: '交易者', eventKind: 'corporate', entities: ['MANTA'], quotes: [] }),
      magnitudeOf: () => ({
        s1: 2, s2: 1, s3: 0, s4: 0, s5: 3, score: 15,
        s1Reason: '金额有限', s2Reason: '单一项目', s3Reason: '一次性', s4Reason: '日常', s5Reason: '3 小时内',
        magnitude: 4, systemic: false, sensitivity: 'medium'
      }),
      vocabulary: emptyAnalysisModelVocabulary
    }
    const result = await readNewsAnalysisForItem(deps, ITEM)
    expect(result.state).toBe('available')
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.detail.whatText).toContain('Manta')
  })

  it('createNewsInterpretationReader：新信号组能读到 available，指纹失因不是 no-group', async () => {
    const catalog = createSourceCatalog(sourceCatalogEntries)
    const item = {
      itemId: ITEM, sourceId: 'binance-square-news', title: 'Manta 创始人回应', summary: 's',
      publishedAt: '2026-12-26T06:30:00.000Z', detectedAt: '2026-12-26T06:31:00.000Z',
      sourceCategory: 'news', sourceTrust: 'medium', eventType: 'news', primaryRawRecordId: 'raw-1',
      canonicalDedupeKey: 'k', severityHint: 'info', timelineStatus: 'evaluated', normalizerVersion: 'v1'
    }
    const reader = createNewsInterpretationReader({
      catalog,
      prepareSnapshot: async () => ({ state: 'unavailable' as const, errorCode: 'analysis-missing-evidence:news-trigger-evidence-missing' }),
      pipeline: { listItems: () => [item] } as never,
      repository: {
        listEventGroups: () => [groupOf()],
        listRuns: () => [runOf()],
        getSnapshot: () => snapshotOf(ITEM),
        getSummaryForRun: () => summaryOf(interpretation)
      } as never,
      now: () => asOf,
      latestNewsSentiment: () => ({
        itemId: ITEM, sourceId: 'binance-square-news', publishedAt: item.publishedAt, scoredAt: asOf,
        polarity: 'neutral', strength: 3, confidence: 80, symbols: [], reasonCode: 'c', engine: 'model', caveats: []
      }) as never
    })
    const result = await reader(ITEM)
    expect(result).toMatchObject({ state: 'available', runId: 'mi-ar-1', summaryId: 'mi-as-1' })
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.currentEvidenceFingerprintReason ?? '').not.toBe('no-group')
  })
})
