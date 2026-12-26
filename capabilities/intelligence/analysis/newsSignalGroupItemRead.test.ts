import { describe, expect, it, vi } from 'vitest'

import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary } from '@capabilities/shared-contracts'
import { createSourceCatalog } from '@capabilities/data-sources/browser'
import { sourceCatalogEntries } from '@capabilities/generated/sourceRegistry'
import {
  createNewsInterpretationReader,
  newsInterpretationRunLookup
} from './analysisNewsInterpretationRead'
import { readNewsAnalysisForItem, type NewsAnalysisReadDependencies } from './newsAnalysisDetailRead'

/**
 * #103 读侧最小设计 §5.7（2026-12-26）：按条目直查**信号账本**（与列表「已分析」同一把键），
 * 不再扫事件组猜运行。这里钉住 10 组用例里的读侧 9 组（显示层三态在 bazaar 既有用例）。
 */

const asOf = '2026-12-26T06:54:57.435Z'
const catalog = createSourceCatalog(sourceCatalogEntries)
const ITEM = 'item-binance-square-news:402947783025540'
const OTHER = 'item-binance-square-news:402947999999999'
const ANCHOR = 'item-binance-square-news:402947000000099'
const STORY_KEY = `story:2026-12-26:${ANCHOR}`

type LedgerRow = Readonly<{ changeHash: string; analysisRunId: string | null }>
type SnapshotSlot = EvidenceSnapshot | 'throw' | undefined

function groupOf(id: string, overrides: Readonly<Partial<EventGroup>> = {}): EventGroup {
  return {
    id, schemaVersion: 1, status: 'open', groupType: 'sentiment',
    mergeKey: `signal|news-sentiment|item:${ITEM}`, firstObservedAt: asOf, lastObservedAt: asOf,
    reviewDeadlineAt: asOf, eventRefs: [], triggerCount: 1, reviewCount: 0, currentSummaryId: null,
    supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf, ...overrides
  }
}

function runOf(overrides: Readonly<Partial<AnalysisRun>> = {}): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'news', eventGroupId: 'mi-eg-1', snapshotId: 'mi-es-1', snapshotHash: 'snap-hash',
    analysisPhase: 'initial', triggerKey: 'signal.news-sentiment.strong-story', idempotencyKey: 'key-1',
    status: 'succeeded', attempt: 1, retryOfRunId: null, modelProviderId: null, modelId: null,
    policyVersion: 'p', promptVersion: 'v', skillVersion: 's', outputSchemaVersion: 1,
    jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null, validationMode: null,
    queuedAt: asOf, startedAt: asOf, completedAt: asOf, ...overrides
  }
}

function snapshotOf(triggerItemId: string, id = 'mi-es-1', eventGroupId = 'mi-eg-1'): EvidenceSnapshot {
  return {
    id, schemaVersion: 3, eventGroupId, asOf, dataCutoff: asOf, snapshotHash: 'snap-hash',
    profileId: 'crypto-market-analysis-v1',
    facts: [{ factId: `triggered-news:${triggerItemId}`, domain: 'sentiment', subject: '', subjectLabel: 'Manta', metric: 'news-sentiment', evidenceRefId: `news:${triggerItemId}` }],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: `news:${triggerItemId}` }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'p',
    trigger: { source: 'intelligence-item', itemId: triggerItemId, factId: `triggered-news:${triggerItemId}`, evidenceRefId: `news:${triggerItemId}` }
  } as unknown as EvidenceSnapshot
}

function anchoredBy(group: EventGroup, itemId: string): boolean {
  if (group.eventRefs.includes(itemId)) return true
  if (group.mergeKey === `signal|news-sentiment|item:${itemId}`) return true
  return group.mergeKey.startsWith('signal|news-sentiment|story:') && group.mergeKey.endsWith(`:${itemId}`)
}

function fakeRepo(input: Readonly<{
  groups?: readonly EventGroup[]
  runs?: readonly AnalysisRun[]
  snapshots?: Readonly<Record<string, SnapshotSlot>>
  ledger?: readonly LedgerRow[] | ((keys: readonly string[]) => readonly LedgerRow[])
}>) {
  const groups = input.groups ?? []
  const runs = input.runs ?? []
  const snapshots = input.snapshots ?? {}
  const calls = {
    ledger: [] as (readonly string[])[],
    getRun: [] as string[],
    getEventGroup: [] as string[],
    listRunsForGroup: [] as string[],
    anchoring: [] as string[],
    snapshot: [] as string[]
  }
  return {
    calls,
    repo: {
      listLatestSignalLedgerStates: (keys: readonly string[]) => {
        calls.ledger.push(keys)
        return typeof input.ledger === 'function' ? input.ledger(keys) : input.ledger ?? []
      },
      getRun: (id: string) => { calls.getRun.push(id); return runs.find(candidate => candidate.id === id) },
      getEventGroup: (id: string) => { calls.getEventGroup.push(id); return groups.find(candidate => candidate.id === id) },
      listRunsForGroup: (id: string) => { calls.listRunsForGroup.push(id); return runs.filter(candidate => candidate.eventGroupId === id) },
      listEventGroupsAnchoringItem: (itemId: string) => {
        calls.anchoring.push(itemId)
        return groups.filter(group => anchoredBy(group, itemId))
      },
      getSnapshot: (id: string) => {
        calls.snapshot.push(id)
        const slot = snapshots[id]
        if (slot === 'throw') throw new Error(`bad snapshot ${id}`)
        return slot
      }
    }
  }
}

function summaryOf(runId: string, action: string, id = 'mi-as-1'): AnalysisSummary {
  return {
    id, schemaVersion: 3, analysisKind: 'news', analysisRunId: runId, eventGroupId: 'mi-eg-1', version: 1,
    newsInterpretation: {
      analysisKind: 'news', schemaVersion: 1, id, runId, itemId: ITEM, createdAt: asOf,
      what: { evidenceRefId: `news:${ITEM}`, actor: '', action, whyRelated: '影响 MANTA 情绪。', stance: 'neutral' as const },
      reading: { checks: [{ evidenceRefId: `news:${ITEM}`, effect: 'supports' as const, statement: '当条新闻本身为准' }], contradiction: false, verdict: 'supports' as const },
      outlook: { direction: 'neutral' as const, mechanism: '情绪面传导。', watchFor: [], invalidation: { refKind: 'instant' as const, at: asOf } },
      gaps: []
    },
    conclusion: { direction: 'neutral', summary: 'x', change: '', causalChain: 'x', conditions: [] },
    evidenceRefs: [`news:${ITEM}`], createdAt: asOf
  } as unknown as AnalysisSummary
}

function detailDeps(
  repo: ReturnType<typeof fakeRepo>['repo'],
  overrides: Readonly<Partial<Pick<NewsAnalysisReadDependencies, 'dedupeKeyOf' | 'judgementOf' | 'magnitudeOf'>> & {
    summaryForRun?: (runId: string) => AnalysisSummary | undefined
  }> = {}
): NewsAnalysisReadDependencies {
  return {
    repository: {
      ...repo,
      getSummaryForRun: overrides.summaryForRun ?? ((runId: string) => summaryOf(runId, '默认摘要'))
    },
    ...(overrides.dedupeKeyOf === undefined ? {} : { dedupeKeyOf: overrides.dedupeKeyOf }),
    judgementOf: overrides.judgementOf ?? (() => ({ titleZh: 'Manta 创始人回应', audience: '交易者', eventKind: 'corporate', entities: ['MANTA'], quotes: [] })),
    ...(overrides.magnitudeOf === undefined ? {} : { magnitudeOf: overrides.magnitudeOf }),
    vocabulary: emptyAnalysisModelVocabulary
  }
}

function readerOf(
  repo: ReturnType<typeof fakeRepo>['repo'],
  latestSentiment: (itemId: string, asOf: string) => unknown,
  itemId: string = ITEM,
  now: string = asOf
) {
  return createNewsInterpretationReader({
    catalog,
    prepareSnapshot: async () => ({ state: 'unavailable' as const, errorCode: 'analysis-missing-evidence:news-trigger-evidence-missing' }),
    pipeline: {
      listItems: () => [{
        itemId, sourceId: 'binance-square-news', title: 'Manta 创始人回应', summary: 's',
        publishedAt: '2026-12-26T06:30:00.000Z', detectedAt: '2026-12-26T06:31:00.000Z',
        sourceCategory: 'news', sourceTrust: 'medium', eventType: 'news', primaryRawRecordId: 'raw-1',
        canonicalDedupeKey: 'k', severityHint: 'info', timelineStatus: 'evaluated', normalizerVersion: 'v1'
      }]
    } as never,
    repository: { ...repo, getSummaryForRun: () => summaryOf('mi-ar-1', '摘要') } as never,
    now: () => now,
    latestNewsSentiment: () => latestSentiment(itemId, now) as never
  })(itemId)
}

function sentimentOf(itemId: string, storyKey?: string) {
  return {
    itemId, sourceId: 'binance-square-news', publishedAt: '2026-12-26T06:30:00.000Z', scoredAt: asOf,
    polarity: 'neutral', strength: 3, confidence: 80, symbols: [], reasonCode: 'c', engine: 'model', caveats: [],
    ...(storyKey === undefined ? {} : { storyKey })
  }
}

describe('#103 §5.7：条目 → 信号账本 → 候选运行', () => {
  it('1) story 非锚点账本命中：item/storyKey 账本行指向 story 组 run（快照 trigger 是锚点），detail 与 reader 都 available', async () => {
    const group = groupOf('mi-eg-story', { mergeKey: `signal|news-sentiment|${STORY_KEY}` })
    const storyRun = runOf({ id: 'mi-ar-story', eventGroupId: group.id, snapshotId: 'mi-es-story' })
    const { repo, calls } = fakeRepo({
      groups: [group],
      runs: [storyRun],
      snapshots: { 'mi-es-story': snapshotOf(ANCHOR, 'mi-es-story', group.id) },
      ledger: keys => (keys.includes(STORY_KEY) ? [{ changeHash: STORY_KEY, analysisRunId: 'mi-ar-story' }] : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM, STORY_KEY)
    expect(lookup.group?.id).toBe('mi-eg-story')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-story'])
    expect(calls.anchoring).toEqual([ITEM])
    expect(lookup.snapshotUnreadable).toBe(false)

    const detail = await readNewsAnalysisForItem(detailDeps(repo, {
      dedupeKeyOf: () => STORY_KEY,
      summaryForRun: runId => summaryOf(runId, 'story 非锚点的摘要', 'mi-as-story')
    }), ITEM)
    expect(detail.state).toBe('available')
    if (detail.state === 'available') expect(detail.detail.whatText).toBe('story 非锚点的摘要')

    const read = await readerOf({ ...repo, listLatestSignalLedgerStates: repo.listLatestSignalLedgerStates }, () => sentimentOf(ITEM, STORY_KEY), ITEM)
    // reader 通过 latestNewsSentiment 的 storyKey 算同一把键（不再依赖调用方传 dedupeKey）。
    expect(read).toMatchObject({ state: 'available' })
  })

  it('2) 旧 eventRefs 成功 + 新 story 非锚点成功（账本指向新 run）：新 run 胜出，不被旧组旧 run 压住', async () => {
    const oldGroup = groupOf('mi-eg-old', { mergeKey: `sentiment|${ITEM}`, eventRefs: [ITEM] })
    const storyGroup = groupOf('mi-eg-story', { mergeKey: `signal|news-sentiment|${STORY_KEY}` })
    const oldRun = runOf({ id: 'mi-ar-old', eventGroupId: oldGroup.id, snapshotId: 'mi-es-old', completedAt: '2026-12-26T06:50:00.000Z' })
    const newRun = runOf({ id: 'mi-ar-new', eventGroupId: storyGroup.id, snapshotId: 'mi-es-new', completedAt: '2026-12-26T06:56:00.000Z' })
    const { repo } = fakeRepo({
      groups: [oldGroup, storyGroup],
      runs: [oldRun, newRun],
      snapshots: {
        'mi-es-old': snapshotOf(ITEM, 'mi-es-old', oldGroup.id),
        'mi-es-new': snapshotOf(ANCHOR, 'mi-es-new', storyGroup.id)
      },
      ledger: keys => (keys.includes(STORY_KEY) ? [{ changeHash: STORY_KEY, analysisRunId: 'mi-ar-new' }] : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM, STORY_KEY)
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-new', 'mi-ar-old'])
    expect(lookup.group?.id).toBe('mi-eg-story')

    const summaries: Record<string, AnalysisSummary> = {
      'mi-ar-old': summaryOf('mi-ar-old', '旧组旧摘要', 'mi-as-old'),
      'mi-ar-new': summaryOf('mi-ar-new', '新 story 摘要', 'mi-as-new')
    }
    const detail = await readNewsAnalysisForItem(detailDeps(repo, {
      dedupeKeyOf: () => STORY_KEY,
      summaryForRun: runId => summaries[runId]
    }), ITEM)
    expect(detail.state).toBe('available')
    if (detail.state === 'available') expect(detail.detail.whatText).toBe('新 story 摘要')
  })

  it('3) 无账本无锚定组 + 别的新闻组坏快照：detail/reader 都 none，零 getSnapshot、无关 snapshot 不被请求', async () => {
    const unrelatedGroup = groupOf('mi-eg-other', { mergeKey: 'signal|news-sentiment|story:2026-12-26:item-other-anchor' })
    const unrelatedRun = runOf({ id: 'mi-ar-other', eventGroupId: unrelatedGroup.id, snapshotId: 'mi-es-other' })
    const { repo, calls } = fakeRepo({
      groups: [unrelatedGroup],
      runs: [unrelatedRun],
      snapshots: { 'mi-es-other': 'throw' },
      // 别的键的成员行：不属于本键变体，不能当本条目候选
      ledger: () => [{ changeHash: `item:${OTHER}`, analysisRunId: 'mi-ar-other' }]
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group).toBeUndefined()
    expect(lookup.matchedRuns).toEqual([])
    expect(lookup.snapshotUnreadable).toBe(false)
    expect(calls.snapshot).toEqual([])
    expect(calls.getRun).toEqual([])

    const detail = await readNewsAnalysisForItem(detailDeps(repo), ITEM)
    expect(detail).toEqual({ state: 'none' })
    const read = await readerOf({ ...repo }, () => sentimentOf(ITEM), ITEM)
    expect(read).toMatchObject({ state: 'none' })
    expect(calls.snapshot).toEqual([])
    expect(calls.snapshot).not.toContain('mi-es-other')
  })

  it('4) 账本候选快照坏：detail failed(news-interpretation-snapshot-unreadable)，reader none + snapshot-unreadable，不静默', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const group = groupOf('mi-eg-1')
    const badRun = runOf({ id: 'mi-ar-bad', eventGroupId: group.id, snapshotId: 'mi-es-bad' })
    const { repo } = fakeRepo({
      groups: [group],
      runs: [badRun],
      snapshots: { 'mi-es-bad': 'throw' },
      ledger: keys => (keys.includes(`item:${ITEM}`) ? [{ changeHash: `item:${ITEM}`, analysisRunId: 'mi-ar-bad' }] : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.matchedRuns).toEqual([])
    expect(lookup.snapshotUnreadable).toBe(true)
    expect((console.warn as unknown as { mock: { calls: unknown[][] } }).mock.calls.some(
      call => String(call[0]).includes('MI_NEWS_INTERPRETATION_SNAPSHOT_UNREADABLE')
    )).toBe(true)

    const detail = await readNewsAnalysisForItem(detailDeps(repo), ITEM)
    expect(detail).toEqual({ state: 'failed', reason: 'news-interpretation-snapshot-unreadable' })
    const read = await readerOf({ ...repo, getSummaryForRun: () => undefined } as never, () => sentimentOf(ITEM), ITEM)
    expect(read).toMatchObject({ state: 'none', currentEvidenceFingerprintReason: 'snapshot-unreadable' })
    vi.restoreAllMocks()
  })

  it('5) Manta 真实形状：base 失败行 + :retry1 成功行 → 选成功 run，证据卡 4/15/S1–S5', async () => {
    const group = groupOf('mi-eg-1', { mergeKey: `signal|news-sentiment|item:${ITEM}` })
    const failRun = runOf({ id: 'mi-ar-c0ec', eventGroupId: group.id, snapshotId: 'mi-es-fail', status: 'failed', completedAt: '2026-12-26T06:50:00.000Z' })
    const okRun = runOf({ id: 'mi-ar-4e52', eventGroupId: group.id, snapshotId: 'mi-es-ok', status: 'succeeded', completedAt: '2026-12-26T06:54:57.435Z' })
    const { repo } = fakeRepo({
      groups: [group],
      runs: [failRun, okRun],
      snapshots: {
        'mi-es-fail': snapshotOf(ITEM, 'mi-es-fail', group.id),
        'mi-es-ok': snapshotOf(ITEM, 'mi-es-ok', group.id)
      },
      ledger: keys => (keys.includes(`item:${ITEM}`)
        ? [
            { changeHash: `item:${ITEM}`, analysisRunId: 'mi-ar-c0ec' },
            { changeHash: `item:${ITEM}:retry1`, analysisRunId: 'mi-ar-4e52' }
          ]
        : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-4e52', 'mi-ar-c0ec'])
    const detail = await readNewsAnalysisForItem(detailDeps(repo, {
      summaryForRun: runId => (runId === 'mi-ar-4e52' ? summaryOf(runId, 'Manta 创始人回应摘要', 'mi-as-ok') : undefined),
      magnitudeOf: () => ({ s1: 2, s2: 1, s3: 0, s4: 0, s5: 3, score: 15, magnitude: 4, systemic: false, sensitivity: 'medium' })
    }), ITEM)
    expect(detail.state).toBe('available')
    if (detail.state !== 'available') throw new Error('expected available')
    expect(detail.detail.why).toMatchObject({ magnitude: 4, score: 15, s1: 2, s2: 1, s3: 0, s4: 0, s5: 3 })
    expect(detail.detail.whatText).toBe('Manta 创始人回应摘要')
    const read = await readerOf({ ...repo, getSummaryForRun: () => summaryOf('mi-ar-4e52', '摘要', 'mi-as-ok') } as never, () => sentimentOf(ITEM), ITEM)
    expect(read).toMatchObject({ state: 'available', runId: 'mi-ar-4e52' })
  })

  it('6) 多组 running/completed：新 story run 在跑 → reader in-flight（group=新组），detail 仍取最新成功；跑成后 reader 取新成功', async () => {
    const oldGroup = groupOf('mi-eg-old', { mergeKey: `sentiment|${ITEM}`, eventRefs: [ITEM] })
    const storyGroup = groupOf('mi-eg-story', { mergeKey: `signal|news-sentiment|${STORY_KEY}` })
    const oldRun = runOf({ id: 'mi-ar-old', eventGroupId: oldGroup.id, snapshotId: 'mi-es-old', status: 'succeeded', completedAt: '2026-12-26T06:50:00.000Z' })
    const newRun = runOf({
      id: 'mi-ar-running', eventGroupId: storyGroup.id, snapshotId: 'mi-es-new', status: 'running',
      queuedAt: '2026-12-26T06:55:00.000Z', startedAt: '2026-12-26T06:55:01.000Z', completedAt: null
    })
    const { repo } = fakeRepo({
      groups: [oldGroup, storyGroup],
      runs: [oldRun, newRun],
      snapshots: {
        'mi-es-old': snapshotOf(ITEM, 'mi-es-old', oldGroup.id),
        'mi-es-new': snapshotOf(ANCHOR, 'mi-es-new', storyGroup.id)
      },
      ledger: keys => (keys.includes(STORY_KEY) ? [{ changeHash: STORY_KEY, analysisRunId: 'mi-ar-running' }] : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM, STORY_KEY)
    expect(lookup.group?.id).toBe('mi-eg-story')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-running', 'mi-ar-old'])

    const summaries: Record<string, AnalysisSummary> = {
      'mi-ar-old': summaryOf('mi-ar-old', '旧成功摘要', 'mi-as-old'),
      'mi-ar-running': summaryOf('mi-ar-running', '新成功摘要', 'mi-as-new')
    }
    const detailWhileRunning = await readNewsAnalysisForItem(detailDeps(repo, {
      dedupeKeyOf: () => STORY_KEY,
      summaryForRun: runId => summaries[runId]
    }), ITEM)
    expect(detailWhileRunning.state).toBe('available')
    if (detailWhileRunning.state === 'available') expect(detailWhileRunning.detail.whatText).toBe('旧成功摘要')

    const readInFlight = await readerOf({ ...repo }, () => sentimentOf(ITEM, STORY_KEY), ITEM, '2026-12-26T06:56:00.000Z')
    expect(readInFlight).toMatchObject({ state: 'in-flight', runId: 'mi-ar-running' })

    const succeededRun = { ...newRun, status: 'succeeded' as const, completedAt: '2026-12-26T06:57:00.000Z' }
    const done = fakeRepo({
      groups: [oldGroup, storyGroup],
      runs: [oldRun, succeededRun],
      snapshots: {
        'mi-es-old': snapshotOf(ITEM, 'mi-es-old', oldGroup.id),
        'mi-es-new': snapshotOf(ANCHOR, 'mi-es-new', storyGroup.id)
      },
      ledger: keys => (keys.includes(STORY_KEY) ? [{ changeHash: STORY_KEY, analysisRunId: 'mi-ar-running' }] : [])
    })
    const readAfter = await readerOf(done.repo, () => sentimentOf(ITEM, STORY_KEY), ITEM, '2026-12-26T06:58:00.000Z')
    expect(readAfter).toMatchObject({ state: 'available' })
    if (readAfter.state === 'available') expect(readAfter.runId).toBe('mi-ar-running')
  })

  it('7) 孤儿 run（账本指向的 run 其组已删）：跳过 → none，不 failed，不读快照', async () => {
    const orphanRun = runOf({ id: 'mi-ar-orphan', eventGroupId: 'mi-eg-deleted', snapshotId: 'mi-es-orphan' })
    const { repo, calls } = fakeRepo({
      groups: [],
      runs: [orphanRun],
      snapshots: { 'mi-es-orphan': 'throw' },
      ledger: keys => (keys.includes(`item:${ITEM}`) ? [{ changeHash: `item:${ITEM}`, analysisRunId: 'mi-ar-orphan' }] : [])
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group).toBeUndefined()
    expect(lookup.matchedRuns).toEqual([])
    expect(lookup.snapshotUnreadable).toBe(false)
    expect(calls.snapshot).toEqual([])
    expect(await readNewsAnalysisForItem(detailDeps(repo), ITEM)).toEqual({ state: 'none' })
  })

  it('8) 旧组手动解读兼容：无账本时 eventRefs/item 锚组内 trigger 匹配的 run 可用；同组别的条目 run 不匹配', async () => {
    const legacy = groupOf('mi-eg-legacy', { mergeKey: `sentiment|${ITEM}`, eventRefs: [ITEM] })
    const mine = runOf({ id: 'mi-ar-mine', eventGroupId: legacy.id, snapshotId: 'mi-es-mine' })
    const other = runOf({ id: 'mi-ar-other', eventGroupId: legacy.id, snapshotId: 'mi-es-other' })
    const { repo } = fakeRepo({
      groups: [legacy],
      runs: [mine, other],
      snapshots: {
        'mi-es-mine': snapshotOf(ITEM, 'mi-es-mine', legacy.id),
        'mi-es-other': snapshotOf(OTHER, 'mi-es-other', legacy.id)
      },
      ledger: []
    })
    const lookup = newsInterpretationRunLookup(repo, ITEM)
    expect(lookup.group?.id).toBe('mi-eg-legacy')
    expect(lookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-mine'])
    expect(await readNewsAnalysisForItem(detailDeps(repo, {
      summaryForRun: runId => (runId === 'mi-ar-mine' ? summaryOf(runId, '旧手动解读摘要', 'mi-as-mine') : undefined)
    }), ITEM)).toMatchObject({ state: 'available' })

    // mergeKey item 锚（eventRefs 为空的旧手动组 / 无 run 组也能定位）
    const anchored = groupOf('mi-eg-anchored', { mergeKey: `signal|news-sentiment|item:${ITEM}` })
    const anchoredRun = runOf({ id: 'mi-ar-anchored', eventGroupId: anchored.id, snapshotId: 'mi-es-anchored' })
    const anchoredRepo = fakeRepo({
      groups: [anchored],
      runs: [anchoredRun],
      snapshots: { 'mi-es-anchored': snapshotOf(ITEM, 'mi-es-anchored', anchored.id) },
      ledger: []
    })
    const anchoredLookup = newsInterpretationRunLookup(anchoredRepo.repo, ITEM)
    expect(anchoredLookup.matchedRuns.map(entry => entry.run.id)).toEqual(['mi-ar-anchored'])
  })

  it('9) 调用数上界与重复读：无 listEventGroups/listRuns 全量；getSnapshot 只碰本条目候选；reader 一次 lookup 复用', async () => {
    const anchoredGroup = groupOf('mi-eg-anchored', { mergeKey: `signal|news-sentiment|item:${ITEM}` })
    const storyGroup = groupOf('mi-eg-story', { mergeKey: `signal|news-sentiment|${STORY_KEY}` })
    const anchoredMine = runOf({ id: 'mi-ar-anchored', eventGroupId: anchoredGroup.id, snapshotId: 'mi-es-anchored', completedAt: '2026-12-26T06:51:00.000Z' })
    const anchoredOther = runOf({ id: 'mi-ar-anchored-other', eventGroupId: anchoredGroup.id, snapshotId: 'mi-es-anchored-other', completedAt: '2026-12-26T06:52:00.000Z' })
    const ledgerStoryRun = runOf({ id: 'mi-ar-story', eventGroupId: storyGroup.id, snapshotId: 'mi-es-story', completedAt: '2026-12-26T06:54:00.000Z' })
    const unrelated = runOf({ id: 'mi-ar-unrelated', eventGroupId: 'mi-eg-unrelated', snapshotId: 'mi-es-unrelated' })
    const unrelatedGroup = groupOf('mi-eg-unrelated', { mergeKey: 'signal|news-sentiment|item:item-other' })
    const { repo, calls } = fakeRepo({
      groups: [anchoredGroup, storyGroup, unrelatedGroup],
      runs: [anchoredMine, anchoredOther, ledgerStoryRun, unrelated],
      snapshots: {
        'mi-es-anchored': snapshotOf(ITEM, 'mi-es-anchored', anchoredGroup.id),
        'mi-es-anchored-other': snapshotOf(OTHER, 'mi-es-anchored-other', anchoredGroup.id),
        'mi-es-story': snapshotOf(ANCHOR, 'mi-es-story', storyGroup.id),
        'mi-es-unrelated': 'throw'
      },
      ledger: keys => (keys.includes(STORY_KEY)
        ? [
            { changeHash: STORY_KEY, analysisRunId: 'mi-ar-story' },
            // 坏/重复行：同 run 去重、非本键行忽略
            { changeHash: STORY_KEY, analysisRunId: 'mi-ar-story' },
            { changeHash: 'item:item-other', analysisRunId: 'mi-ar-unrelated' }
          ]
        : [])
    })
    const repoWithSummary = {
      ...repo,
      getSummaryForRun: (runId: string) => summaryOf(runId, '上界用例摘要', `mi-as-${runId}`)
    }
    const deps: NewsAnalysisReadDependencies = {
      repository: repoWithSummary,
      dedupeKeyOf: () => STORY_KEY,
      judgementOf: () => ({ titleZh: 'Manta 创始人回应', audience: '交易者', eventKind: 'corporate', entities: [], quotes: [] }),
      magnitudeOf: () => ({ s1: 2, s2: 1, s3: 0, s4: 0, s5: 3, score: 15, magnitude: 4, systemic: false, sensitivity: 'medium' }),
      vocabulary: emptyAnalysisModelVocabulary
    }
    const detail1 = await readNewsAnalysisForItem(deps, ITEM)
    expect(detail1.state).toBe('available')
    // 单次上限：账本候选 ≤ 变体数（2 个 distinct run）→ getRun 2 次；锚定组 1 个 → 其 run 2 条；
    // 快照只读候选（story run + anchored 两条）+ 组选择后 groupRuns 不读快照 → ≤ 账本候选数 + 锚定组 run 数（4）。
    expect(calls.ledger).toHaveLength(1)
    expect(calls.getRun.length).toBeLessThanOrEqual(2)
    expect(calls.snapshot.length).toBeLessThanOrEqual(4)
    expect(calls.snapshot).toContain('mi-es-story')
    expect(calls.snapshot).toContain('mi-es-anchored')
    expect(calls.snapshot).not.toContain('mi-es-unrelated')

    const snapshotCountAfterFirst = calls.snapshot.length
    const ledgerCountAfterFirst = calls.ledger.length
    const detail2 = await readNewsAnalysisForItem(deps, ITEM)
    expect(detail2.state).toBe('available')
    // 无跨请求缓存也能重复可预测：第二次同上限（≤4），不随历史 run 总数增长；无 listRuns/listEventGroups 可调。
    expect(calls.snapshot.length - snapshotCountAfterFirst).toBeLessThanOrEqual(4)
    expect(calls.ledger.length - ledgerCountAfterFirst).toBe(1)

    // 同一次 reader 读：currentFingerprint 与主读共用一次 lookup（ledger/anchoring 各只多 1 次，不翻倍）
    const readerRepo = { ...repo, getSummaryForRun: () => summaryOf('mi-ar-1', 'reader 摘要', 'mi-as-r') } as never
    const ledgerBefore = calls.ledger.length
    const anchoringBefore = calls.anchoring.length
    await readerOf(readerRepo, () => sentimentOf(ITEM, STORY_KEY), ITEM, '2026-12-26T06:55:00.000Z')
    expect(calls.ledger.length - ledgerBefore).toBe(1)
    expect(calls.anchoring.length - anchoringBefore).toBe(1)
  })
})
