import { describe, expect, it, vi } from 'vitest'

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

describe('#103 复核返工：性能受控 / 快照异常隔离 / 多组与孤儿边界', () => {
  it('性能：锚定组只读候选组快照；30 个无关组（快照会抛错）一个都不读；重复读只重取匹配那一条', () => {
    const anchored = groupOf()
    const itemRun = runOf()
    const irrelevant = Array.from({ length: 30 }, (_, index) => ({
      group: groupOf({ id: `mi-eg-other-${index}`, mergeKey: `signal|news-sentiment|item:item-other-${index}` }),
      run: runOf({ id: `mi-ar-other-${index}`, eventGroupId: `mi-eg-other-${index}`, snapshotId: `mi-es-other-${index}` })
    }))
    const calls: string[] = []
    const repo = {
      listEventGroups: () => [anchored, ...irrelevant.map(entry => entry.group)],
      listRuns: () => [itemRun, ...irrelevant.map(entry => entry.run)],
      getSnapshot: (id: string) => {
        calls.push(id)
        // 无关组的快照故意坏掉：候选组优先时它们根本不会被读，不能把详情拖垮。
        if (id.startsWith('mi-es-other')) throw new Error('unrelated snapshot is corrupt')
        return snapshotOf(ITEM)
      }
    }
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-1')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-1'])
    expect(calls).toEqual(['mi-es-1'])
    const again = newsInterpretationRunLookup(repo, ITEM)
    expect(again.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-1'])
    // 重复读：除了为返回匹配快照对象重取 mi-es-1 一次，30 个无关快照始终没被读到
    expect(calls.every(id => id === 'mi-es-1')).toBe(true)
    expect(calls.length).toBeLessThanOrEqual(2)
  })

  it('性能：story 组非锚点条目退到新闻组扫描时，快照 trigger 读一次写不可变缓存；重复读增量 ≤1 次', () => {
    const story = groupOf({ id: 'mi-eg-story', mergeKey: 'signal|news-sentiment|story:2026-12-26:anchor-item' })
    const anchorRun = runOf({ id: 'mi-ar-anchor', eventGroupId: story.id, snapshotId: 'mi-es-anchor' })
    const targetRun = runOf({ id: 'mi-ar-target', eventGroupId: story.id, snapshotId: 'mi-es-target' })
    const others = Array.from({ length: 15 }, (_, index) => ({
      group: groupOf({ id: `mi-eg-s-${index}`, mergeKey: `signal|news-sentiment|story:2026-12-26:anchor-${index}` }),
      run: runOf({ id: `mi-ar-s-${index}`, eventGroupId: `mi-eg-s-${index}`, snapshotId: `mi-es-s-${index}` })
    }))
    const calls: string[] = []
    const repo = {
      listEventGroups: () => [story, ...others.map(entry => entry.group)],
      listRuns: () => [anchorRun, targetRun, ...others.map(entry => entry.run)],
      getSnapshot: (id: string) => {
        calls.push(id)
        if (id === 'mi-es-s-0') throw new Error('one unrelated corrupt snapshot')
        if (id === 'mi-es-anchor') return snapshotOf('anchor-item', 'mi-es-anchor', story.id)
        if (id === 'mi-es-target') return snapshotOf(ITEM, 'mi-es-target', story.id)
        return snapshotOf(`other-${id}`, id, 'mi-eg-any')
      }
    }
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-story')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-target'])
    expect(lookup.snapshotUnreadable).toBe(false)
    const firstCount = calls.length
    const again = newsInterpretationRunLookup(repo, ITEM)
    expect(again.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-target'])
    // 缓存生效：第二次不再解析其它新闻组快照；只剩两端——为返回匹配快照对象重取 target 那一次，
    // 以及上次抛错的坏快照（失败不写缓存，下次还会重试，但只有它自己）。
    const secondCalls = calls.slice(firstCount)
    expect(secondCalls.every(id => id === 'mi-es-target' || id === 'mi-es-s-0')).toBe(true)
    expect(secondCalls.length).toBeLessThanOrEqual(2)
  })

  it('异常隔离：候选组该条快照全坏 → snapshotUnreadable；详情读口 failed（不静默 none）；reader 明说读不到', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const corrupt = (): EvidenceSnapshot => { throw new Error('bad JSON snapshot') }
    const repo = {
      listEventGroups: () => [groupOf()],
      listRuns: () => [runOf()],
      getSnapshot: corrupt
    }
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-1')
    expect(lookup.matchedRuns).toEqual([])
    expect(lookup.snapshotUnreadable).toBe(true)
    expect((console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.some(
      call => String(call[0]).includes('MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE')
    )).toBe(true)
    const detail = await readNewsAnalysisForItem({
      repository: { listEventGroups: () => [groupOf()], listRuns: () => [runOf()], getSnapshot: corrupt, getSummaryForRun: () => undefined },
      vocabulary: emptyAnalysisModelVocabulary
    }, ITEM)
    expect(detail).toEqual({ state: 'failed', reason: 'news-interpretation-snapshot-unreadable' })

    const catalog = createSourceCatalog(sourceCatalogEntries)
    const now = '2026-12-26T06:56:00.000Z'
    const reader = createNewsInterpretationReader({
      catalog,
      prepareSnapshot: async () => ({ state: 'unavailable' as const, errorCode: 'evidence-missing' }),
      pipeline: {
        listItems: () => [{
          itemId: ITEM, sourceId: 'binance-square-news', title: 'Manta 创始人回应', summary: 's',
          publishedAt: '2026-12-26T06:30:00.000Z', detectedAt: '2026-12-26T06:31:00.000Z',
          sourceCategory: 'news', sourceTrust: 'medium', eventType: 'news', primaryRawRecordId: 'raw-1',
          canonicalDedupeKey: 'k', severityHint: 'info', timelineStatus: 'evaluated', normalizerVersion: 'v1'
        }]
      } as never,
      repository: {
        listEventGroups: () => [groupOf()], listRuns: () => [runOf()], getSnapshot: corrupt, getSummaryForRun: () => undefined
      } as never,
      now: () => now,
      latestNewsSentiment: () => ({
        itemId: ITEM, sourceId: 'binance-square-news', publishedAt: '2026-12-26T06:30:00.000Z', scoredAt: now,
        polarity: 'neutral', strength: 3, confidence: 80, symbols: [], reasonCode: 'c', engine: 'model', caveats: []
      }) as never
    })
    const read = await reader(ITEM)
    expect(read).toMatchObject({ state: 'none', currentEvidenceFingerprintReason: 'snapshot-unreadable' })
    vi.restoreAllMocks()
  })

  it('异常隔离：候选组里一条坏快照不拖垮同组另一条可读匹配；无关坏快照不拖垮详情', async () => {
    const g = groupOf()
    const good = runOf({ id: 'mi-ar-good', snapshotId: 'mi-es-good' })
    const bad = runOf({ id: 'mi-ar-bad', snapshotId: 'mi-es-bad', status: 'failed' })
    const repo = {
      listEventGroups: () => [g],
      listRuns: () => [good, bad],
      getSnapshot: (id: string) => {
        if (id === 'mi-es-bad') throw new Error('bad snapshot')
        return snapshotOf(ITEM, 'mi-es-good', g.id)
      }
    }
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-good'])
    expect(lookup.snapshotUnreadable).toBe(false)
    const detail = await readNewsAnalysisForItem({
      repository: { ...repo, getSummaryForRun: () => summaryOf(interpretation) },
      judgementOf: () => ({ titleZh: 'Manta 创始人回应', audience: '交易者', eventKind: 'corporate', entities: ['MANTA'], quotes: [] }),
      magnitudeOf: () => ({ s1: 2, s2: 1, s3: 0, s4: 0, s5: 3, score: 15, magnitude: 4, systemic: false, sensitivity: 'medium' }),
      vocabulary: emptyAnalysisModelVocabulary
    }, ITEM)
    expect(detail.state).toBe('available')
  })

  it('多组匹配：旧 eventRefs 组与新 item 锚组同含该 item 时按最新完成/入场选组；running 最新 → reader 报 in-flight', async () => {
    const oldGroup = groupOf({ id: 'mi-eg-old', eventRefs: [ITEM], mergeKey: `sentiment|${ITEM}` })
    const newGroup = groupOf({ id: 'mi-eg-new' })
    const oldRun = runOf({ id: 'mi-ar-old', eventGroupId: oldGroup.id, status: 'succeeded', completedAt: '2026-12-26T06:50:00.000Z', snapshotId: 'mi-es-old' })
    const runningRun = runOf({
      id: 'mi-ar-running', eventGroupId: newGroup.id, status: 'running', snapshotId: 'mi-es-new',
      queuedAt: '2026-12-26T06:55:00.000Z', startedAt: '2026-12-26T06:55:01.000Z', completedAt: null
    })
    const repo = {
      listEventGroups: () => [oldGroup, newGroup],
      listRuns: () => [oldRun, runningRun],
      getSnapshot: (id: string) => snapshotOf(ITEM, id, id === 'mi-es-old' ? oldGroup.id : newGroup.id)
    }
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-new')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-running', 'mi-ar-old'])
    expect(lookup.groupRuns.map(entry => entry.id)).toEqual(['mi-ar-running'])

    const catalog = createSourceCatalog(sourceCatalogEntries)
    const now = '2026-12-26T06:56:00.000Z'
    const reader = createNewsInterpretationReader({
      catalog,
      prepareSnapshot: async () => ({ state: 'unavailable' as const, errorCode: 'evidence-missing' }),
      pipeline: {
        listItems: () => [{
          itemId: ITEM, sourceId: 'binance-square-news', title: 'Manta 创始人回应', summary: 's',
          publishedAt: '2026-12-26T06:30:00.000Z', detectedAt: '2026-12-26T06:31:00.000Z',
          sourceCategory: 'news', sourceTrust: 'medium', eventType: 'news', primaryRawRecordId: 'raw-1',
          canonicalDedupeKey: 'k', severityHint: 'info', timelineStatus: 'evaluated', normalizerVersion: 'v1'
        }]
      } as never,
      repository: { ...repo, getSummaryForRun: () => undefined } as never,
      now: () => now,
      latestNewsSentiment: () => ({
        itemId: ITEM, sourceId: 'binance-square-news', publishedAt: '2026-12-26T06:30:00.000Z', scoredAt: now,
        polarity: 'neutral', strength: 3, confidence: 80, symbols: [], reasonCode: 'c', engine: 'model', caveats: []
      }) as never
    })
    const result = await reader(ITEM)
    expect(result).toMatchObject({ state: 'in-flight', runId: 'mi-ar-running' })
  })

  it('孤儿 run（组已删）：即使快照 trigger 指向该 item 也报 none，不凭孤儿 run 声称有判读', async () => {
    const orphanRepo = {
      listEventGroups: () => [],
      listRuns: () => [runOf()],
      getSnapshot: () => snapshotOf(ITEM),
      getSummaryForRun: () => summaryOf(interpretation)
    }
    const lookup = newsInterpretationRunLookup(orphanRepo, ITEM)
    expect(lookup.group).toBeUndefined()
    expect(lookup.matchedRuns).toEqual([])
    expect(lookup.snapshotUnreadable).toBe(false)
    const detail = await readNewsAnalysisForItem({ repository: orphanRepo, vocabulary: emptyAnalysisModelVocabulary }, ITEM)
    expect(detail).toEqual({ state: 'none' })
  })
})
