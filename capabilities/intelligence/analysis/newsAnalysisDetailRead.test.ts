import { describe, expect, it } from 'vitest'

import type { AnalysisRun, AnalysisSummary, EventGroup, EvidenceSnapshot } from '@capabilities/briefing/browser'
import { emptyAnalysisModelVocabulary, type MarketAnalysisReadableNames } from '@capabilities/shared-contracts'
import { readNewsAnalysisForItem, type NewsAnalysisReadDependencies } from './newsAnalysisDetailRead'

/**
 * 按 itemId 读最近一次成功判读的投影（R53 §9.4 WP3）。
 *
 * 守五件能反向变红的事：
 * 1. 多条成功只取最近一次；失败/作废 run 不算「有分析」；
 * 2. 缺摘要 / 无 run → `none`，不造半页内容；
 * 3. 存储或依赖异常 → `failed`，不吞成「暂无」；
 * 4. 投影只含本屏两卡字段，不带 verdict/object/io/meta/scoringComposition；
 * 5. 同一组里别的条目快照不串到这条上。
 */

const asOf = '2026-12-23T00:00:00.000Z'
const ITEM = 'item-news-1'
const OTHER_ITEM = 'item-news-2'
const vocabulary: MarketAnalysisReadableNames = {
  ...emptyAnalysisModelVocabulary,
  metric: { 'change-1d-usd': '稳定币规模' }
}

const group: EventGroup = {
  id: 'mi-eg-1', schemaVersion: 1, status: 'open', groupType: 'sentiment', mergeKey: 'sentiment|item-news-1',
  firstObservedAt: asOf, lastObservedAt: asOf, reviewDeadlineAt: asOf, eventRefs: [ITEM, OTHER_ITEM],
  triggerCount: 1, reviewCount: 0, currentSummaryId: null, supersededByGroupId: null, revision: 1, createdAt: asOf, updatedAt: asOf
}

function run(overrides: Readonly<Partial<AnalysisRun>> = {}): AnalysisRun {
  return {
    id: 'mi-ar-1', schemaVersion: 1, analysisKind: 'news', eventGroupId: group.id, snapshotId: 'mi-es-1', snapshotHash: 'snap-hash',
    analysisPhase: 'initial', triggerKey: 'news.manual', idempotencyKey: 'key-1', status: 'succeeded', attempt: 1,
    retryOfRunId: null, modelProviderId: null, modelId: null, policyVersion: 'p', promptVersion: 'v',
    skillVersion: 's', outputSchemaVersion: 3, jobRunId: null, traceId: null, failureCode: null, failureDetailCode: null,
    validationMode: 'strict', queuedAt: asOf, startedAt: asOf, completedAt: asOf,
    ...overrides
  }
}

const fact = {
  evidenceRefId: 'query:defillama-stablecoins:capital:stablecoins:change-1d-usd:t:1',
  subject: 'stablecoins', metric: 'change-1d-usd', value: -1234.5, unit: 'usd', observedAt: '2026-12-22T01:07:34.291Z'
}

function snapshotFor(itemId: string, id = 'mi-es-1'): EvidenceSnapshot {
  return {
    id, schemaVersion: 3, eventGroupId: group.id, asOf, dataCutoff: asOf, snapshotHash: 'snap-hash',
    profileId: 'crypto-market-analysis-v1',
    facts: [
      { factId: `triggered-news:${itemId}`, domain: 'sentiment', subject: '', subjectLabel: 't', metric: 'news-sentiment', evidenceRefId: `news:${itemId}` },
      { factId: 'mi-fact-1', domain: 'capital', ...fact }
    ],
    missingDomains: [], caveats: [], evidenceRefs: [{ evidenceRefId: `news:${itemId}` }, { evidenceRefId: fact.evidenceRefId }],
    sourceHealth: [], createdAt: asOf, policyVersion: 'p',
    trigger: { source: 'intelligence-item', itemId, factId: `triggered-news:${itemId}`, evidenceRefId: `news:${itemId}` }
  } as unknown as EvidenceSnapshot
}

function interpretation(overrides: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return {
    analysisKind: 'news', schemaVersion: 1, id: 'mi-as-1', runId: 'mi-ar-1', itemId: ITEM, createdAt: asOf,
    what: { evidenceRefId: `news:${ITEM}`, actor: '', action: '以太坊现货 ETF 单日净流出 123 万美元。', whyRelated: '影响 ETH 现货的申赎通道。', stance: 'bearish' },
    reading: {
      checks: [{ evidenceRefId: fact.evidenceRefId, effect: 'supports', statement: '支持' }],
      contradiction: false, verdict: 'supports'
    },
    outlook: {
      direction: 'bearish', mechanism: '偏空；连续赎回时授权参与者卖出底层资产。', watchFor: [], invalidation: { refKind: 'instant', at: asOf },
      economicImpactText: '涉及约 123 万美元的赎回，影响做市商的库存账本，持续一到两天。',
      invalidationText: '若后续净流入转正，这个看法就不成立。'
    },
    deepReview: { transfer: true, reason: '资金面影响待深评' },
    gaps: [],
    ...overrides
  }
}

function summaryOf(interpretationBody: Readonly<Record<string, unknown>> | undefined): AnalysisSummary {
  return {
    id: 'mi-as-1', schemaVersion: 3, analysisKind: 'news', analysisRunId: 'mi-ar-1', eventGroupId: group.id, version: 1,
    ...(interpretationBody === undefined ? {} : { newsInterpretation: interpretationBody }),
    conclusion: { direction: 'bearish', summary: 'x', change: '', causalChain: 'x', conditions: [] },
    evidenceRefs: [`news:${ITEM}`],
    createdAt: asOf
  } as unknown as AnalysisSummary
}

function deps(overrides: Readonly<{
  runs?: readonly AnalysisRun[]
  snapshots?: Readonly<Record<string, EvidenceSnapshot | undefined>>
  summaryForRun?: (runId: string) => AnalysisSummary | undefined
  judgementOf?: NewsAnalysisReadDependencies['judgementOf']
  magnitudeOf?: NewsAnalysisReadDependencies['magnitudeOf']
  materialsOf?: NewsAnalysisReadDependencies['materialsOf']
  listRuns?: () => readonly AnalysisRun[]
}> = {}): NewsAnalysisReadDependencies {
  const snapshots = overrides.snapshots ?? { 'mi-es-1': snapshotFor(ITEM) }
  const runsOf = overrides.listRuns ?? (() => overrides.runs ?? [run()])
  return {
    repository: {
      // #103 新读口：无账本时只走显式锚定组（老用例 group.eventRefs 含 ITEM）。
      listLatestSignalLedgerStates: () => [],
      getRun: id => runsOf().find(candidate => candidate.id === id),
      getEventGroup: id => (id === group.id ? group : undefined),
      listRunsForGroup: groupId => runsOf().filter(candidate => candidate.eventGroupId === groupId),
      listEventGroupsAnchoringItem: itemId => (group.eventRefs.includes(itemId) ? [group] : []),
      getSnapshot: id => snapshots[id],
      getSummaryForRun: overrides.summaryForRun ?? (() => summaryOf(interpretation()))
    },
    judgementOf: overrides.judgementOf ?? (() => ({
      titleZh: '以太坊现货 ETF 净流出 123 万美元',
      audience: '做市商',
      eventKind: 'etf-flow',
      entities: ['ETH', 'FETH'],
      quotes: ['净流出扩大']
    })),
    magnitudeOf: overrides.magnitudeOf ?? (() => ({
      s1: 3, s2: 4, s3: 2, s4: 1, s5: 2, score: 19,
      s1Reason: '涉及主流资产', s2Reason: '资金直接相关', s3Reason: '影响持续两天', s4Reason: '范围有限', s5Reason: '已有数据验证',
      magnitude: 7, systemic: false, sensitivity: 'high'
    })),
    vocabulary,
    ...(overrides.materialsOf === undefined ? {} : { materialsOf: overrides.materialsOf })
  }
}

describe('readNewsAnalysisForItem：成功投影只含本屏消费字段', () => {
  it('成功：why / audienceText / economicImpactText / extracted / checks / invalidationText / deepReview / whatText / transmission 齐，且不带殿详情技术块', async () => {
    const result = await readNewsAnalysisForItem(deps(), ITEM)
    expect(result).toEqual({
      state: 'available',
      detail: {
        why: {
          s1: 3, s2: 4, s3: 2, s4: 1, s5: 2, score: 19,
          s1Reason: '涉及主流资产', s2Reason: '资金直接相关', s3Reason: '影响持续两天', s4Reason: '范围有限', s5Reason: '已有数据验证',
          magnitude: 7, systemic: false, sensitivity: 'high'
        },
        audienceText: '做市商',
        economicImpactText: '涉及约 123 万美元的赎回，影响做市商的库存账本，持续一到两天。',
        extracted: { eventKind: 'ETF 资金流', entities: ['ETH', 'FETH'], quotes: ['净流出扩大'] },
        checks: [{ effect: 'supports', label: expect.stringContaining('稳定币规模'), value: '-1,234.5 usd', observedAt: '2026-12-22T01:07:34.291Z' }],
        invalidationText: '若后续净流入转正，这个看法就不成立。',
        deepReview: { transfer: true, reason: '资金面影响待深评' },
        whatText: '以太坊现货 ETF 单日净流出 123 万美元。',
        transmission: '偏空；连续赎回时授权参与者卖出底层资产。'
      }
    })
    if (result.state !== 'available') throw new Error('expected available')
    // 四个重复/技术块不搬进本屏：缺键，不是空对象。
    for (const key of ['verdict', 'object', 'io', 'meta', 'scoringComposition']) {
      expect(result.detail).not.toHaveProperty(key)
    }
    // why 不再重复携带 audience（受众只在 audienceText 一处）。
    expect(result.detail.why).not.toHaveProperty('audience')
  })

  it('缺块不补字：没有量级/拆解/读数/深评 → 只留确实存在的字段，不写「暂无」「未知」', async () => {
    const sparse = interpretation({
      reading: { checks: [], contradiction: false, verdict: 'unrelated' },
      outlook: { direction: 'neutral', mechanism: '传导待观察。', watchFor: [], invalidation: { refKind: 'instant', at: asOf } },
      deepReview: undefined
    })
    const result = await readNewsAnalysisForItem(deps({
      summaryForRun: () => summaryOf(sparse),
      judgementOf: () => ({ titleZh: '标题' }),
      magnitudeOf: () => undefined
    }), ITEM)
    expect(result).toEqual({
      state: 'available',
      detail: { whatText: '以太坊现货 ETF 单日净流出 123 万美元。', transmission: '传导待观察。' }
    })
    if (result.state !== 'available') throw new Error('expected available')
    for (const key of ['why', 'audienceText', 'economicImpactText', 'extracted', 'checks', 'invalidationText', 'deepReview']) {
      expect(result.detail).not.toHaveProperty(key)
    }
    expect(JSON.stringify(result)).not.toContain('暂无')
    expect(JSON.stringify(result)).not.toContain('未知')
  })

  it('有成功 run、读成功但投影里没有任何可画块 → empty（与「无 run / 无摘要」的 none 分开）', async () => {
    const result = await readNewsAnalysisForItem(deps({
      summaryForRun: () => summaryOf(undefined),
      judgementOf: () => ({ titleZh: '标题' }),
      magnitudeOf: () => undefined
    }), ITEM)
    expect(result).toEqual({ state: 'empty' })
  })

  it('有成功 run 但摘要里判读的每块都是空串 → 投影无可画块，仍 empty 不是 available', async () => {
    const blank = interpretation({
      what: { evidenceRefId: `news:${ITEM}`, actor: '', action: '   ', whyRelated: '', stance: 'neutral' },
      reading: { checks: [], contradiction: false, verdict: 'unrelated' },
      outlook: { direction: 'neutral', mechanism: '', watchFor: [], invalidation: { refKind: 'instant', at: asOf }, economicImpactText: '', invalidationText: '' },
      deepReview: undefined
    })
    const result = await readNewsAnalysisForItem(deps({
      summaryForRun: () => summaryOf(blank),
      judgementOf: () => ({ titleZh: '标题' }),
      magnitudeOf: () => undefined
    }), ITEM)
    expect(result).toEqual({ state: 'empty' })
  })
})

describe('readNewsAnalysisForItem：最近成功 run 的选择', () => {
  it('无事件组 / 无 run → none', async () => {
    expect(await readNewsAnalysisForItem(deps({ runs: [] }), ITEM)).toEqual({ state: 'none' })
    const noGroup: NewsAnalysisReadDependencies = {
      ...deps(),
      repository: { ...deps().repository, listEventGroupsAnchoringItem: () => [], listRunsForGroup: () => [], getRun: () => undefined, getEventGroup: () => undefined }
    }
    expect(await readNewsAnalysisForItem(noGroup, ITEM)).toEqual({ state: 'none' })
  })

  it('只有失败 / 作废 / 被取代的 run → none', async () => {
    const runs = [
      run({ id: 'r-failed', status: 'failed', completedAt: '2026-12-22T01:00:00.000Z' }),
      run({ id: 'r-invalid', status: 'invalid-output', completedAt: '2026-12-22T02:00:00.000Z' }),
      run({ id: 'r-cancelled', status: 'cancelled', completedAt: '2026-12-22T03:00:00.000Z' }),
      run({ id: 'r-stale', status: 'stale', completedAt: '2026-12-22T04:00:00.000Z' })
    ]
    expect(await readNewsAnalysisForItem(deps({ runs }), ITEM)).toEqual({ state: 'none' })
  })

  it('多条成功：取结束时刻最新的那一条，即使后一条是失败也不盖掉它', async () => {
    const older = run({ id: 'r-old', snapshotId: 'mi-es-old', completedAt: '2026-12-21T00:00:00.000Z' })
    const newest = run({ id: 'r-new', snapshotId: 'mi-es-new', completedAt: '2026-12-22T00:00:00.000Z' })
    const failedLater = run({ id: 'r-fail', snapshotId: 'mi-es-fail', status: 'failed', completedAt: '2026-12-23T00:00:00.000Z' })
    const snapshots = {
      'mi-es-old': snapshotFor(ITEM, 'mi-es-old'),
      'mi-es-new': snapshotFor(ITEM, 'mi-es-new'),
      'mi-es-fail': snapshotFor(ITEM, 'mi-es-fail')
    }
    const summaryForRun = (runId: string) => {
      if (runId === 'r-new') return summaryOf(interpretation({ what: { evidenceRefId: `news:${ITEM}`, actor: '', action: '最新一次判读', whyRelated: '', stance: 'neutral' } }))
      if (runId === 'r-old') return summaryOf(interpretation({ what: { evidenceRefId: `news:${ITEM}`, actor: '', action: '更早一次判读', whyRelated: '', stance: 'neutral' } }))
      return summaryOf(interpretation())
    }
    const result = await readNewsAnalysisForItem(deps({ runs: [older, newest, failedLater], snapshots, summaryForRun }), ITEM)
    expect(result.state).toBe('available')
    if (result.state !== 'available') throw new Error('expected available')
    expect(result.detail.whatText).toBe('最新一次判读')
  })

  it('成功 run 但摘要缺失 → none（成功但空节不是「有分析」）', async () => {
    expect(await readNewsAnalysisForItem(deps({ summaryForRun: () => undefined }), ITEM)).toEqual({ state: 'none' })
  })

  it('同组里别的条目的快照不串：trigger.itemId 不匹配的 run 不参与', async () => {
    const otherRun = run({ id: 'r-other', snapshotId: 'mi-es-other' })
    const snapshots = { 'mi-es-other': snapshotFor(OTHER_ITEM, 'mi-es-other') }
    const result = await readNewsAnalysisForItem(deps({
      runs: [otherRun],
      snapshots,
      summaryForRun: () => summaryOf(interpretation({ itemId: OTHER_ITEM }))
    }), ITEM)
    expect(result).toEqual({ state: 'none' })
  })

  it('按 itemId 读回对应条目的判读，不会拿同组另一条的摘要', async () => {
    const itemOneRun = run({ id: 'r-one', snapshotId: 'mi-es-one' })
    const itemTwoRun = run({ id: 'r-two', snapshotId: 'mi-es-two' })
    const snapshots = {
      'mi-es-one': snapshotFor(ITEM, 'mi-es-one'),
      'mi-es-two': snapshotFor(OTHER_ITEM, 'mi-es-two')
    }
    const summaryForRun = (runId: string) => summaryOf(interpretation({
      runId,
      itemId: runId === 'r-one' ? ITEM : OTHER_ITEM,
      what: { evidenceRefId: 'news:x', actor: '', action: runId === 'r-one' ? '第一条的判读' : '第二条的判读', whyRelated: '', stance: 'neutral' }
    }))
    const two = await readNewsAnalysisForItem(deps({ runs: [itemOneRun, itemTwoRun], snapshots, summaryForRun }), ITEM)
    expect(two.state === 'available' ? two.detail.whatText : 'n/a').toBe('第一条的判读')
  })
})

describe('readNewsAnalysisForItem：读失败与边界', () => {
  it('存储/依赖异常 → failed（带原因），不抛给界面也不吞成 none', async () => {
    const failed = await readNewsAnalysisForItem(deps({
      listRuns: () => { throw new Error('sqlite locked') }
    }), ITEM)
    expect(failed).toEqual({ state: 'failed', reason: 'sqlite locked' })

    const portFailed = await readNewsAnalysisForItem(deps({
      judgementOf: () => { throw new Error('judgement store unreadable') }
    }), ITEM)
    expect(portFailed).toEqual({ state: 'failed', reason: 'judgement store unreadable' })
  })

  it('空 itemId → none', async () => {
    expect(await readNewsAnalysisForItem(deps(), '')).toEqual({ state: 'none' })
  })
})
