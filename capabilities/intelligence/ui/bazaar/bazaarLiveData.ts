import type { NewsAnalysisDetailView, NewsAnalysisReadView } from '../../contracts/newsAnalysisRead'
import type { NewsSentimentItemDetail, NewsSentimentItemView } from '../../contracts/newsSentimentUiContracts'
import type { NewsSentimentStorageReason } from '../../contracts/newsSentimentStorage'
import type { NewsSentimentPatrolView } from '../../news-sentiment/newsSentimentPatrolView'
import { usableTranslatedTitle } from '../../news-sentiment/newsTitleLanguage'
import type { SquareHotTopicsBoardView } from '../../contracts/squareHotTopicsBoard'
import type {
  BazaarHotTopic,
  BazaarNewsCheck,
  BazaarNewsItem,
  BazaarPatrolEntry
} from './bazaarModel'

export type BazaarLoadState = 'loading' | 'available' | 'empty' | 'unavailable'

export type BazaarLiveNews = Readonly<{
  state: BazaarLoadState
  items: readonly BazaarNewsItem[]
  newestAt: string | null
  reason: NewsSentimentStorageReason | null
  message: string | null
}>

export type BazaarLiveHot = Readonly<{
  state: BazaarLoadState
  items: readonly BazaarHotTopic[]
  capturedAt: string | null
  expired: boolean
  message: string | null
}>

export type BazaarLivePatrol = Readonly<{
  state: 'loading' | 'available' | 'unavailable'
  rounds: readonly BazaarPatrolEntry[]
  message: string | null
}>

export type BazaarLiveDetail = Readonly<{
  state: 'idle' | 'loading' | 'available' | 'missing' | 'unavailable'
  item: BazaarNewsItem | undefined
  message: string | null
}>

const EMPTY_CHECKS: readonly BazaarNewsCheck[] = Object.freeze([])

function analysisFieldsOf(analysis: NewsAnalysisDetailView | undefined): Partial<BazaarNewsItem> {
  if (analysis === undefined) return {}
  const why = analysis.why
  const extracted = analysis.extracted
  return {
    ...(why?.magnitude === undefined ? {} : { magnitude: why.magnitude }),
    ...(why?.score === undefined ? {} : { magnitudeScore: why.score }),
    ...(why?.s1 === undefined ? {} : { s1: why.s1 }),
    ...(why?.s2 === undefined ? {} : { s2: why.s2 }),
    ...(why?.s3 === undefined ? {} : { s3: why.s3 }),
    ...(why?.s4 === undefined ? {} : { s4: why.s4 }),
    ...(why?.s5 === undefined ? {} : { s5: why.s5 }),
    ...(why?.s1Reason === undefined ? {} : { s1Reason: why.s1Reason }),
    ...(why?.s2Reason === undefined ? {} : { s2Reason: why.s2Reason }),
    ...(why?.s3Reason === undefined ? {} : { s3Reason: why.s3Reason }),
    ...(why?.s4Reason === undefined ? {} : { s4Reason: why.s4Reason }),
    ...(why?.s5Reason === undefined ? {} : { s5Reason: why.s5Reason }),
    ...(why?.systemic === undefined ? {} : { systemic: why.systemic }),
    ...(why?.sensitivity === undefined ? {} : { sensitivity: why.sensitivity }),
    ...(analysis.audienceText === undefined ? {} : { audience: analysis.audienceText }),
    ...(analysis.economicImpactText === undefined ? {} : { economicImpact: analysis.economicImpactText }),
    ...(analysis.invalidationText === undefined ? {} : { invalidation: analysis.invalidationText }),
    ...(analysis.deepReview === undefined ? {} : {
      deepReviewTransfer: analysis.deepReview.transfer,
      deepReviewReason: analysis.deepReview.reason ?? null
    }),
    ...(extracted?.eventKind === undefined ? {} : { extractedEventKind: extracted.eventKind }),
    ...(extracted?.entities === undefined ? {} : { entities: extracted.entities }),
    ...(extracted?.quotes === undefined ? {} : { quotes: extracted.quotes }),
    checks: (analysis.checks ?? EMPTY_CHECKS).map((check) => ({
      effect: check.effect,
      label: check.label,
      value: check.value,
      observedAt: check.observedAt ?? null
    }))
  }
}

/** 列表行 → 屏内 view 模型。 */
export function mapBazaarNewsItem(
  item: NewsSentimentItemView,
  locale: string
): BazaarNewsItem {
  const translated = usableTranslatedTitle(item, locale)
  const title = translated ?? item.title
  const judgmentState = item.judgmentState ?? (item.promptVersion === 'news-admission-v1' ? 'admission-only' : 'judged')
  return {
    id: item.itemId,
    source: item.sourceId,
    publishedAt: item.publishedAt,
    title,
    titleEn: title !== item.title ? item.title : null,
    url: item.url ?? null,
    eventKind: item.eventKind ?? null,
    magnitude: null,
    magnitudeScore: null,
    s1: null,
    s2: null,
    s3: null,
    s4: null,
    s5: null,
    s1Reason: null,
    s2Reason: null,
    s3Reason: null,
    s4Reason: null,
    s5Reason: null,
    systemic: null,
    sensitivity: null,
    audience: null,
    economicImpact: null,
    what: null,
    transmission: null,
    invalidation: null,
    interpretationFact: null,
    market: null,
    reason: null,
    fact: null,
    deepRead: null,
    deepReviewTransfer: null,
    deepReviewReason: null,
    symbols: item.symbols,
    entities: [],
    quotes: [],
    bodyState: '',
    bodyExcerpt: '',
    bodyChars: 0,
    analyzed: false,
    scored: judgmentState !== 'admission-only',
    judgmentState
  }
}

/** 详情行 + 分析结论读口 → 屏内 view 模型。 */
export function mapBazaarNewsDetail(
  detail: NewsSentimentItemDetail,
  locale: string
): BazaarNewsItem {
  const base = mapBazaarNewsItem(detail, locale)
  const analysis: NewsAnalysisReadView | undefined = detail.analysis
  const analysisDetail = analysis?.state === 'available' ? analysis.detail : undefined
  return {
    ...base,
    fact: detail.factText ?? null,
    interpretationFact: detail.interpretationFact ?? analysisDetail?.whatText ?? null,
    market: detail.market ?? analysisDetail?.transmission ?? null,
    bodyExcerpt: detail.bodyExcerpt ?? '',
    bodyChars: detail.bodyChars ?? 0,
    bodyState: detail.bodyState ?? '',
    ...analysisFieldsOf(analysisDetail),
    analysisState: analysis?.state ?? 'none',
    ...(analysis?.state === 'failed' && analysis.reason !== undefined ? { analysisFailureReason: analysis.reason } : {})
  }
}

export function mapBazaarHotBoard(view: SquareHotTopicsBoardView): BazaarLiveHot {
  if (view.state === 'not-captured') {
    return { state: 'empty', items: [], capturedAt: null, expired: false, message: null }
  }
  const items: BazaarHotTopic[] = view.rows.map((row) => ({
    rank: row.rank,
    tag: row.topicTag,
    url: row.topicUrl === '' ? null : row.topicUrl,
    discussing: row.discussingCount ?? null,
    importance: row.importance ?? null,
    eventKind: row.eventKind ?? null,
    interpretation: row.interpretation ?? null,
    coin: row.coinSymbol ?? null,
    change: row.coinChange ?? null,
    postWorthy: row.postWorthy ?? null
  }))
  return {
    state: items.length === 0 ? 'empty' : 'available',
    items,
    capturedAt: view.capturedAt,
    expired: view.state === 'expired',
    message: null
  }
}

export function mapBazaarPatrol(view: NewsSentimentPatrolView): BazaarLivePatrol {
  const rounds: BazaarPatrolEntry[] = view.rounds.map((round) => ({
    at: round.at,
    interpretation: round.interpretation ?? '',
    agentCalled: round.agentCalled
  }))
  return { state: 'available', rounds, message: null }
}

export function bazaarLatestPatrolEntry(rounds: readonly BazaarPatrolEntry[]): BazaarPatrolEntry | undefined {
  let latest: BazaarPatrolEntry | undefined
  for (const round of rounds) {
    if (latest === undefined || round.at > latest.at) latest = round
  }
  return latest
}
