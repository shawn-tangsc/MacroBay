/**
 * 申猴 · 情报黑市（v2 静态还原）的纯模型：筛选、排序、情报条顺序、标签映射与文案键。
 *
 * 静态阶段只吃 `bazaarStaticData.ts` 的真实快照；不含任何 IPC/存储读取。
 * 所有可见文字都经 `resolveText(bazaarKey(...))`，不在这里写句子字面量。
 */
export const BAZAAR_KEY_BASE = 'pages.intelligence.bazaar'

export type BazaarResolveText = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export function bazaarKey(path: string): string {
  return `${BAZAAR_KEY_BASE}.${path}`
}

export type BazaarWindowId = 'all' | '1h' | '4h' | '24h' | '7d'

export const BAZAAR_WINDOWS: readonly BazaarWindowId[] = Object.freeze(['all', '1h', '4h', '24h', '7d'])

export const BAZAAR_WINDOW_MS: Readonly<Record<Exclude<BazaarWindowId, 'all'>, number>> = Object.freeze({
  '1h': 3_600_000,
  '4h': 14_400_000,
  '24h': 86_400_000,
  '7d': 604_800_000
})

export type BazaarHotTopic = Readonly<{
  rank: number
  tag: string
  url: string | null
  discussing: number | null
  importance: number | null
  eventKind: string | null
  interpretation: string | null
  coin: string | null
  change: string | null
  postWorthy: boolean | null
}>

export type BazaarNewsCheck = Readonly<{
  effect: string
  label: string
  value: string
  observedAt: string | null
}>

export type BazaarNewsItem = Readonly<{
  id: string
  source: string
  publishedAt: string
  title: string
  titleEn: string | null
  url: string | null
  eventKind: string | null
  magnitude: number | null
  magnitudeScore: number | null
  s1: number | null
  s2: number | null
  s3: number | null
  s4: number | null
  s5: number | null
  s1Reason: string | null
  s2Reason: string | null
  s3Reason: string | null
  s4Reason: string | null
  s5Reason: string | null
  systemic: boolean | null
  sensitivity: string | null
  audience: string | null
  economicImpact: string | null
  what: string | null
  transmission: string | null
  invalidation: string | null
  interpretationFact: string | null
  market: string | null
  reason: string | null
  fact: string | null
  deepRead: string | null
  deepReviewTransfer: boolean | null
  deepReviewReason: string | null
  symbols: readonly string[]
  entities: readonly string[]
  quotes: readonly string[]
  bodyState: string
  bodyExcerpt: string
  bodyChars: number
  analyzed: boolean
  scored: boolean
  checks?: readonly BazaarNewsCheck[]
}>

export type BazaarPatrolEntry = Readonly<{
  at: string
  interpretation: string
  agentCalled: boolean
}>

export type BazaarStaticMeta = Readonly<{
  hotCapturedAt: string
  hotCount: number
  hotExpired: boolean
  sentimentCount: number
  newsNewestPublishedAt: string
  exportedAt: string
}>

export type BazaarStaticSnapshot = Readonly<{
  meta: BazaarStaticMeta
  hotTopics: readonly BazaarHotTopic[]
  news: readonly BazaarNewsItem[]
  patrol: readonly BazaarPatrolEntry[]
}>

export type BazaarDeckItem =
  | Readonly<{ kind: 'news'; item: BazaarNewsItem }>
  | Readonly<{ kind: 'hot'; item: BazaarHotTopic }>

export type BazaarSelection =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'hot'; rank: number }>
  | Readonly<{ kind: 'news'; id: string }>

const EVENT_KIND_KEYS: Readonly<Record<string, string>> = Object.freeze({
  exploit: 'exploit',
  halt: 'halt',
  listing: 'listing',
  delisting: 'delisting',
  'etf-approval': 'etfApproval',
  enforcement: 'enforcement',
  'macro-release': 'macroRelease',
  policy: 'policy',
  'market-move': 'marketMove',
  'etf-flow': 'etfFlow',
  'capital-flow': 'capitalFlow',
  corporate: 'corporate',
  other: 'other'
})

export function bazaarEventKindText(eventKind: string | null | undefined, resolveText: BazaarResolveText): string {
  if (eventKind === null || eventKind === undefined) return ''
  const key = EVENT_KIND_KEYS[eventKind]
  return key === undefined ? '' : resolveText(bazaarKey(`kind.${key}`))
}

/** 新闻列表/详情的事件类：有且不是 `other` 才显示。 */
export function bazaarNewsKindText(eventKind: string | null | undefined, resolveText: BazaarResolveText): string {
  if (eventKind === null || eventKind === undefined || eventKind === 'other') return ''
  return bazaarEventKindText(eventKind, resolveText)
}

/** 热点卡片/详情的事件类：`other` 也显示「其他」（按 v2）。 */
export function bazaarHotKindText(eventKind: string | null | undefined, resolveText: BazaarResolveText): string {
  return bazaarEventKindText(eventKind, resolveText)
}

const SOURCE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'sec-rss': 'secRss',
  'coindesk-rss': 'coindeskRss',
  'binance-announcements': 'binanceAnnouncements',
  'binance-square-news': 'binanceSquareNews',
  'okx-latest-announcements': 'okxLatestAnnouncements',
  'federal-reserve-rss': 'federalReserveRss',
  'cftc-rss': 'cftcRss'
})

export function bazaarSourceText(sourceId: string, resolveText: BazaarResolveText): string {
  const key = SOURCE_KEYS[sourceId]
  return key === undefined ? '' : resolveText(bazaarKey(`source.${key}`))
}

export function bazaarSensitivityText(sensitivity: string | null | undefined, resolveText: BazaarResolveText): string {
  if (sensitivity === null || sensitivity === undefined) return ''
  const key = sensitivity === 'high' ? 'high' : sensitivity === 'medium' ? 'medium' : sensitivity === 'low' ? 'low' : undefined
  return key === undefined ? '' : resolveText(bazaarKey(`sensitivity.${key}`))
}

const DEEP_READ_KEYS: Readonly<Record<string, string>> = Object.freeze({
  yes: 'deepReadYes',
  no: 'deepReadNo',
  unanswered: 'deepReadUnanswered'
})

/** 深读枚举（yes/no/unanswered）转读者词；未知值不上屏（不直接把枚举码当文案）。 */
export function bazaarDeepReadText(value: string | null | undefined, resolveText: BazaarResolveText): string {
  if (value === null || value === undefined) return ''
  const key = DEEP_READ_KEYS[value.trim().toLowerCase()]
  return key === undefined ? '' : resolveText(bazaarKey(`news.${key}`))
}

export function sortNewsByPublished(news: readonly BazaarNewsItem[]): readonly BazaarNewsItem[] {
  return news.slice().sort((left, right) => (left.publishedAt < right.publishedAt ? 1 : left.publishedAt > right.publishedAt ? -1 : 0))
}

export function sortHotByRank(hotTopics: readonly BazaarHotTopic[]): readonly BazaarHotTopic[] {
  return hotTopics.slice().sort((left, right) => left.rank - right.rank)
}

export function bazaarFilterNews(
  news: readonly BazaarNewsItem[],
  window: BazaarWindowId,
  nowMs: number
): readonly BazaarNewsItem[] {
  const sorted = sortNewsByPublished(news)
  if (window === 'all') return sorted
  const ms = BAZAAR_WINDOW_MS[window]
  return sorted.filter((item) => {
    const parsed = Date.parse(item.publishedAt)
    return Number.isFinite(parsed) && parsed >= nowMs - ms
  })
}

/** 情报条顺序：按发布时间降序的舆情与按 rank 升序的热点交替（news0, hot0, news1, hot1, ...）。 */
export function buildBazaarDeckItems(
  newsSorted: readonly BazaarNewsItem[],
  hotSorted: readonly BazaarHotTopic[]
): readonly BazaarDeckItem[] {
  const items: BazaarDeckItem[] = []
  const total = Math.max(newsSorted.length, hotSorted.length)
  for (let index = 0; index < total; index += 1) {
    const news = newsSorted[index]
    if (news !== undefined) items.push(Object.freeze({ kind: 'news' as const, item: news }))
    const hot = hotSorted[index]
    if (hot !== undefined) items.push(Object.freeze({ kind: 'hot' as const, item: hot }))
  }
  return Object.freeze(items)
}

export function bazaarInitialSelection(newsSorted: readonly BazaarNewsItem[]): BazaarSelection {
  const initial = newsSorted.find((item) => item.analyzed) ?? newsSorted[0]
  return initial === undefined ? { kind: 'none' } : { kind: 'news', id: initial.id }
}

export function bazaarLatestPatrolInterpretation(snapshot: BazaarStaticSnapshot): string {
  const latest = snapshot.patrol[0]
  return latest === undefined ? '' : latest.interpretation
}

export function formatBazaarNumber(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  try {
    return new Intl.NumberFormat(locale).format(value)
  } catch {
    return String(value)
  }
}
