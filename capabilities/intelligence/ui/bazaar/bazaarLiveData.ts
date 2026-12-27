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

/**
 * 分析结果里是否有可展示的评分（量级 / 总分 / S1–S5 任一为有限数字）。
 * 缺失不按 0 处理；只有数字才算「有评分」。
 */
function hasAnalysisScoreOf(why: NewsAnalysisDetailView['why'] | undefined): boolean {
  if (why === undefined) return false
  const values = [why.magnitude, why.score, why.s1, why.s2, why.s3, why.s4, why.s5]
  return values.some((value) => typeof value === 'number' && Number.isFinite(value))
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
    judgmentState,
    ...(item.autoAnalysis === undefined ? {} : { autoAnalysis: item.autoAnalysis })
  }
}

/** 详情行 + 分析结论读口 → 屏内 view 模型。 */
export function mapBazaarNewsDetail(
  detail: NewsSentimentItemDetail,
  locale: string
): BazaarNewsItem {
  const base = mapBazaarNewsItem(detail, locale)
  const analysis = detail.analysis as (NewsAnalysisReadView | { state: 'empty' }) | undefined
  const analysisState = analysis?.state
  const analysisDetail = analysisState === 'available'
    ? (analysis as Extract<NewsAnalysisReadView, { state: 'available' }>).detail
    : undefined
  const scoredByAnalysis = hasAnalysisScoreOf(analysisDetail?.why)
  return {
    ...base,
    analyzed: analysisState === 'available',
    ...(scoredByAnalysis ? { judgmentState: 'judged' as const, scored: true } : {}),
    fact: detail.factText ?? null,
    interpretationFact: detail.interpretationFact ?? analysisDetail?.whatText ?? null,
    market: detail.market ?? analysisDetail?.transmission ?? null,
    bodyExcerpt: detail.bodyExcerpt ?? '',
    bodyChars: detail.bodyChars ?? 0,
    bodyState: detail.bodyState ?? '',
    ...analysisFieldsOf(analysisDetail),
    analysisState: analysisState === 'available' || analysisState === 'empty' || analysisState === 'failed'
      ? analysisState
      : 'none',
    ...(analysisState === 'failed' && 'reason' in (analysis ?? {}) && (analysis as { reason?: string }).reason !== undefined
      ? { analysisFailureReason: (analysis as { reason?: string }).reason }
      : {})
  }
}

export type BazaarFailure = Readonly<{
  reason: string
  /** 存储版本比当前应用新：重试无用，走 needs-restart。 */
  needsRestart: boolean
}>

export type BazaarFailureText = Readonly<{
  unreadable: string
  needsRestart: string
}>

function sanitizeFailureMessage(message: string | null | undefined): string | null {
  const raw = message?.trim() ?? ''
  if (raw === '') return null
  const stripped = raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/u, '').trim()
  if (stripped === '') return null
  if (stripped.includes('news-sentiment-storage-')
    || stripped.startsWith('news-sentiment-')
    || stripped.includes('Product IPC bridge is unavailable')
    || stripped.includes('News sentiment request failed')
    || stripped.includes('News sentiment is unavailable')
    || stripped.includes('Square hot topics board')
    || stripped.includes('Blogger feed')
    || stripped.startsWith('x-bloggers')
    || stripped === 'invalid-as-of'
    || /\bSQLITE_[A-Z0-9_]+\b/u.test(stripped)) {
    return null
  }
  return stripped.length > 160 ? `${stripped.slice(0, 157)}…` : stripped
}

/**
 * 读失败 → 读者可读原因与动作。
 * - 三种 `unavailableReason` 分开：version-newer 走 needs-restart（重试无用），
 *   corrupt-quarantined / unavailable 走可重试的 unreadable；
 * - 异常 message 先脱敏（剥 IPC 包装、内部串与裸 SQLite 码回落到平台 unreadable 句），
 *   保留外部可读原因（如 database locked）并截到 160 字。
 */
export function bazaarFailureReason(
  input: Readonly<{ reason?: string | null; message?: string | null }>,
  texts: BazaarFailureText
): BazaarFailure {
  if (input.reason === 'version-newer') {
    return { reason: texts.needsRestart, needsRestart: true }
  }
  if (input.reason === 'corrupt-quarantined' || input.reason === 'unavailable') {
    return { reason: texts.unreadable, needsRestart: false }
  }
  const sanitized = sanitizeFailureMessage(input.message)
  return { reason: sanitized ?? texts.unreadable, needsRestart: false }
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
    postWorthy: row.postWorthy ?? null,
    ...(row.persistedDays === undefined ? {} : { persistedDays: row.persistedDays })
  }))
  return {
    // 有榜但上游过滤后 0 条仍是 available（保留 capturedAt），由 HotTopicsPanel 显示「这一轮没有市场热点」；
    // 只有从未抓到过（not-captured）才是 empty（尚未抓取热点榜）。
    state: 'available',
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
