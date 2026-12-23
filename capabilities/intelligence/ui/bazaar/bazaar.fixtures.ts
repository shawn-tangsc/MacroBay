/**
 * 申猴 · 情报黑市测试夹具：把 v2 真库导出快照包装成真实读口形状的假 client。
 * 只被 `*.test.*` 引用，产品路径不 import。
 */
import type { NewsSentimentItemDetail, NewsSentimentItemView } from '../../contracts/newsSentimentUiContracts'
import type { NewsAnalysisDetailView } from '../../contracts/newsAnalysisRead'
import type { SquareHotTopicsBoardView } from '../../contracts/squareHotTopicsBoard'
import type { BazaarHotTopic, BazaarNewsItem, BazaarPatrolEntry, BazaarStaticSnapshot, BazaarWindowId } from './bazaarModel'
import { BAZAAR_WINDOW_MS } from './bazaarModel'
import { bazaarFixtureSnapshot } from './bazaarFixtureData'

type QueryInput = { asOf: string; window: BazaarWindowId; scope?: string; sourceId?: string; limit?: number; lightweight?: boolean }

function viewOf(item: BazaarNewsItem): NewsSentimentItemView {
  return {
    itemId: item.id,
    title: item.title,
    sourceId: item.source,
    sourceName: item.source,
    ...(item.url === null ? {} : { url: item.url }),
    publishedAt: item.publishedAt,
    scoredAt: item.publishedAt,
    polarity: 'neutral',
    symbols: [...item.symbols] as NewsSentimentItemView['symbols'],
    reasonCode: 'other',
    ...(item.eventKind === null ? {} : { eventKind: item.eventKind as never }),
    judgmentState: item.judgmentState ?? (item.scored ? 'judged' : 'admission-only'),
    ...(item.autoAnalysis === undefined ? {} : { autoAnalysis: item.autoAnalysis }),
    engine: 'model',
    caveats: []
  }
}

function analysisOf(item: BazaarNewsItem): NewsAnalysisDetailView | undefined {
  if (!item.analyzed) return undefined
  return {
    why: {
      ...(item.magnitude === null ? {} : { magnitude: item.magnitude }),
      ...(item.magnitudeScore === null ? {} : { score: item.magnitudeScore }),
      ...(item.s1 === null ? {} : { s1: item.s1 }),
      ...(item.s2 === null ? {} : { s2: item.s2 }),
      ...(item.s3 === null ? {} : { s3: item.s3 }),
      ...(item.s4 === null ? {} : { s4: item.s4 }),
      ...(item.s5 === null ? {} : { s5: item.s5 }),
      ...(item.s1Reason === null ? {} : { s1Reason: item.s1Reason }),
      ...(item.s2Reason === null ? {} : { s2Reason: item.s2Reason }),
      ...(item.s3Reason === null ? {} : { s3Reason: item.s3Reason }),
      ...(item.s4Reason === null ? {} : { s4Reason: item.s4Reason }),
      ...(item.s5Reason === null ? {} : { s5Reason: item.s5Reason }),
      ...(item.systemic === null ? {} : { systemic: item.systemic }),
      ...(item.sensitivity === null ? {} : { sensitivity: item.sensitivity as 'high' | 'medium' | 'low' })
    },
    ...(item.audience === null ? {} : { audienceText: item.audience }),
    ...(item.economicImpact === null ? {} : { economicImpactText: item.economicImpact }),
    ...(item.invalidation === null ? {} : { invalidationText: item.invalidation }),
    ...(item.deepReviewTransfer === null ? {} : {
      deepReview: {
        transfer: item.deepReviewTransfer,
        ...(item.deepReviewReason === null ? {} : { reason: item.deepReviewReason })
      }
    }),
    ...(item.entities.length === 0 && item.quotes.length === 0 ? {} : {
      extracted: {
        ...(item.entities.length === 0 ? {} : { entities: item.entities }),
        ...(item.quotes.length === 0 ? {} : { quotes: item.quotes })
      }
    }),
    ...(item.checks === undefined ? {} : { checks: item.checks.map((check) => ({
      effect: check.effect as 'supports' | 'contradicts' | 'unrelated',
      label: check.label,
      value: check.value,
      ...(check.observedAt === null ? {} : { observedAt: check.observedAt })
    })) })
  }
}

function detailOf(item: BazaarNewsItem, options: BazaarFixtureOptions): NewsSentimentItemDetail {
  const analysis = analysisOf(item)
  const analysisView = options.analysisFailed === true
    ? { state: 'failed' as const, reason: 'analysis store unavailable' }
    : options.analysisEmpty === true
      ? { state: 'empty' as const }
    : analysis === undefined ? { state: 'none' as const } : { state: 'available' as const, detail: analysis }
  return {
    ...viewOf(item),
    ...(item.fact === null ? {} : { factText: item.fact }),
    ...(item.interpretationFact === null ? {} : { interpretationFact: item.interpretationFact }),
    ...(item.market === null ? {} : { market: item.market }),
    ...(item.bodyExcerpt === '' ? {} : { bodyExcerpt: item.bodyExcerpt }),
    bodyChars: item.bodyChars,
    bodyState: (item.bodyState === '' ? 'available' : item.bodyState) as 'available' | 'too-short' | 'failed',
    analysis: analysisView as never,
    asOf: '2026-10-24T13:00:00.000Z'
  }
}

function boardOf(hotTopics: readonly BazaarHotTopic[], expired: boolean, capturedAt: string): SquareHotTopicsBoardView {
  return {
    state: expired ? 'expired' : 'ok',
    capturedAt,
    sourcePage: '',
    rows: hotTopics.map((hot) => ({
      rank: hot.rank,
      topicTag: hot.tag,
      topicUrl: hot.url ?? '',
      ...(hot.discussing === null ? {} : { discussingCount: hot.discussing }),
      ...(hot.coin === null ? {} : { coinSymbol: hot.coin }),
      ...(hot.change === null ? {} : { coinChange: hot.change }),
      ...(hot.importance === null ? {} : { importance: hot.importance }),
      ...(hot.eventKind === null ? {} : { eventKind: hot.eventKind }),
      ...(hot.interpretation === null ? {} : { interpretation: hot.interpretation }),
      ...(hot.postWorthy === null ? {} : { postWorthy: hot.postWorthy })
    }))
  }
}

export type BazaarFixtureOptions = Readonly<{
  snapshot?: BazaarStaticSnapshot
  /** 模拟读口：'ok' 正常；'unavailable' 列表/详情/热点读失败；'not-captured' 热点未抓取。 */
  listState?: 'ok' | 'unavailable'
  unavailableReason?: 'unavailable' | 'version-newer' | 'corrupt-quarantined'
  windowEmpty?: boolean
  hotState?: 'ok' | 'unavailable' | 'not-captured'
  detailMissing?: boolean
  analysisFailed?: boolean
  analysisEmpty?: boolean
  calls?: { query: QueryInput[] }
}>

export function createBazaarFixtureClients(options: BazaarFixtureOptions = {}) {
  const snapshot = options.snapshot ?? bazaarFixtureSnapshot
  const calls = options.calls ?? { query: [] as QueryInput[] }
  const asOf = snapshot.meta.exportedAt
  const client = {
    query: async (input: QueryInput) => {
      calls.query.push(input)
      if (options.listState === 'unavailable') {
        return {
          state: 'unavailable' as const,
          asOf: input.asOf,
          generatedAt: input.asOf,
          window: input.window,
          items: [],
          caveats: [],
          unavailableReason: (options.unavailableReason ?? 'unavailable') as 'unavailable' | 'version-newer' | 'corrupt-quarantined'
        }
      }
      if (options.windowEmpty === true) {
        return {
          state: 'empty' as const,
          asOf: input.asOf,
          generatedAt: input.asOf,
          window: input.window,
          items: [],
          caveats: []
        }
      }
      const ms = input.window === 'all' ? undefined : BAZAAR_WINDOW_MS[input.window]
      const windowRows = snapshot.news
        .filter((item) => ms === undefined || Date.parse(item.publishedAt) >= Date.parse(asOf) - ms)
        .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
      const availableSources = [...new Set(windowRows.map((item) => item.source))]
        .map((sourceId) => ({ sourceId, sourceName: sourceId }))
      const items = windowRows
        .filter((item) => input.sourceId === undefined || item.source === input.sourceId)
        .slice(0, Math.max(1, Math.min(input.limit ?? 100, 100)))
        .map(viewOf)
      return {
        state: items.length === 0 ? 'empty' as const : 'available' as const,
        asOf: input.asOf,
        generatedAt: input.asOf,
        window: input.window,
        items,
        availableSources,
        caveats: []
      }
    },
    getItem: async (input: { itemId: string; asOf: string }) => {
      if (options.detailMissing === true) return undefined
      const item = snapshot.news.find((entry) => entry.id === input.itemId)
      return item === undefined ? undefined : detailOf(item, options)
    },
    getPatrol: async () => ({
      rounds: snapshot.patrol.map((round) => ({
        at: round.at,
        change: { newTopics: [], dropped: [], surges: [] },
        agentCalled: round.agentCalled,
        interpretation: round.interpretation,
        postWorthySnapshot: []
      })),
      dailySummaries: []
    })
  }
  const boardClient = {
    getBoard: async (): Promise<SquareHotTopicsBoardView> => {
      if (options.hotState === 'unavailable') throw new Error('board read failed')
      if (options.hotState === 'not-captured') return { state: 'not-captured' }
      return boardOf(snapshot.hotTopics, snapshot.meta.hotExpired, snapshot.meta.hotCapturedAt)
    }
  }
  return { client, boardClient, calls }
}
