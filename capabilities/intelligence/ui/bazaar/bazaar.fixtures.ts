/**
 * 申猴 · 情报黑市测试夹具：把 v2 真库导出快照包装成真实读口形状的假 client。
 * 只被 `*.test.*` 引用，产品路径不 import。
 */
import type { NewsSentimentItemDetail, NewsSentimentItemView } from '../../contracts/newsSentimentUiContracts'
import type { NewsAnalysisDetailView } from '../../contracts/newsAnalysisRead'
import type { BloggerFeedView } from '../../contracts/bloggerPosts'
import type { SquareHotTopicsBoardView } from '../../contracts/squareHotTopicsBoard'
import type { MonkeySquadMember, MonkeySquadStatusResult } from '../../contracts/monkeySquadStatus'
import type { BazaarSourceHealthClient, BazaarSourceHealthEntry } from './bazaarSourceHealth'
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
      ...(hot.postWorthy === null ? {} : { postWorthy: hot.postWorthy }),
      ...(hot.persistedDays === undefined ? {} : { persistedDays: hot.persistedDays })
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
  bloggerFeed?: BloggerFeedView
  /** 来源健康读口：'ok' 正常返回 sources；'unavailable' 抛错；'pending' 永不返回（加载中）。 */
  sourceHealth?: 'ok' | 'unavailable' | 'pending'
  /** 班组状态读口：'ok' 正常返回成员；'unavailable' 返回 unavailable；'loading' 永不返回；或直接给完整结果。 */
  squad?: 'ok' | 'unavailable' | 'loading'
  squadStatus?: MonkeySquadStatusResult
  squadMembers?: readonly MonkeySquadMember[]
  /** 覆盖 x-bloggers 及同批来源的最近成功/失败时刻；缺省给一条成功记录。 */
  sourceHealthSources?: readonly BazaarSourceHealthEntry[]
  calls?: { query: QueryInput[] }
}>

const defaultBloggerFeed: BloggerFeedView = {
  state: 'available',
  asOf: '2026-12-22T14:30:16.000Z',
  generatedAt: '2026-12-22T14:30:16.000Z',
  items: [
    {
      id: 'x-post-fixture-1',
      handle: 'market_analyst',
      postedAt: '2026-12-22T12:00:00.000Z',
      url: 'https://x.com/market_analyst/status/1',
      text: '短期波动不改中期结构，链上筹码仍在累积。',
      textState: 'available'
    },
    {
      id: 'x-post-fixture-2',
      handle: 'onchain_researcher',
      postedAt: '2026-12-22T11:00:00.000Z',
      url: 'https://x.com/onchain_researcher/status/2',
      text: '这是一条用于测试展开式的较长观点帖，观点内容超过三行截断阈值，需要读者点击展开全文后才能读完整段内容，用于验证原地展开与收起，并确认截断提示只在展开之后出现。',
      textState: 'available',
      truncated: true
    }
  ]
}

export const defaultSquadMembers: readonly MonkeySquadMember[] = [
  {
    agentId: 'zodiac-monkey-fetch', zodiacKey: 'deputy-monkey-fetch', role: 'deputy', ownerAgentId: 'zodiac-monkey',
    name: { 'zh-CN': '青尾', 'en-US': 'Qingwei' }, roleTitle: { 'zh-CN': '取数', 'en-US': 'Fetch' },
    order: '0901', tone: 'qing', status: 'idle', queuedCount: 0
  },
  {
    agentId: 'zodiac-monkey-digest', zodiacKey: 'deputy-monkey-digest', role: 'deputy', ownerAgentId: 'zodiac-monkey',
    name: { 'zh-CN': '墨尾', 'en-US': 'Mowei' }, roleTitle: { 'zh-CN': '提炼', 'en-US': 'Distill' },
    order: '0902', tone: 'mo', status: 'idle', queuedCount: 0
  },
  {
    agentId: 'zodiac-monkey-news-a', zodiacKey: 'deputy-monkey-news-a', role: 'deputy', ownerAgentId: 'zodiac-monkey',
    name: { 'zh-CN': '白尾', 'en-US': 'Baiwei' }, roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' },
    order: '0903', tone: 'mo', status: 'idle', queuedCount: 0
  },
  {
    agentId: 'zodiac-monkey-news-b', zodiacKey: 'deputy-monkey-news-b', role: 'deputy', ownerAgentId: 'zodiac-monkey',
    name: { 'zh-CN': '朱尾', 'en-US': 'Zhuwei' }, roleTitle: { 'zh-CN': '新闻分析', 'en-US': 'News analysis' },
    order: '0904', tone: 'mo', status: 'idle', queuedCount: 0
  }
]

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
  const bloggerClient = {
    getFeed: async (): Promise<BloggerFeedView> => options.bloggerFeed ?? defaultBloggerFeed
  }
  const defaultSourceHealthSources: readonly BazaarSourceHealthEntry[] = [
    { sourceId: 'x-bloggers', latestSuccessAt: '2026-12-25T06:17:00.000Z' }
  ]
  const sourceHealthClient: BazaarSourceHealthClient = {
    getSources: async () => {
      if (options.sourceHealth === 'unavailable') throw new Error('source health read failed')
      if (options.sourceHealth === 'pending') return await new Promise<never>(() => undefined)
      return { data: { sources: options.sourceHealthSources ?? defaultSourceHealthSources } }
    }
  }
  const squadClient = {
    getStatus: async (): Promise<MonkeySquadStatusResult> => {
      if (options.squadStatus !== undefined) return options.squadStatus
      if (options.squad === 'loading') return await new Promise<never>(() => undefined)
      if (options.squad === 'unavailable') return { state: 'unavailable', reason: 'squad-status-runtime-unavailable' }
      return {
        state: 'available',
        asOf: '2026-12-25T04:00:00.000Z',
        members: options.squadMembers ?? defaultSquadMembers,
        sources: { analysisRuns: 'available', taskRegistry: 'available' }
      }
    }
  }
  return { client, boardClient, bloggerClient, squadClient, sourceHealthClient, calls }
}
