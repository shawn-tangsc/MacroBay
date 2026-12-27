/**
 * 申猴 · 情报黑市（v2）的纯模型：情报条顺序、标签映射与文案键。
 *
 * 真实阶段由 `useBazaarLiveData` 把读口结果映射成本屏 view 模型；这里不读 IPC/存储。
 * 所有可见文字都经 `resolveText(bazaarKey(...))`，不在这里写句子字面量。
 */
import type { NewsSentimentAutoAnalysisView } from '../../news-sentiment/newsSentimentAutoAnalysis'
import type { BloggerPostView } from '../../contracts/bloggerPosts'
import { NEWS_SENTIMENT_SOURCE_IDS } from '../../schema/newsSentiment'

export const BAZAAR_KEY_BASE = 'pages.intelligence.bazaar'

export type BazaarResolveText = (
  key: string,
  params?: Readonly<Record<string, string | number>>
) => string

export function bazaarKey(path: string): string {
  return `${BAZAAR_KEY_BASE}.${path}`
}

/** 品牌副标题里的新闻源数：直接取准入/评分同一份真源清单（不用 availableSources，不随窗口变）。 */
export const BAZAAR_NEWS_SOURCE_COUNT = NEWS_SENTIMENT_SOURCE_IDS.length

export type BazaarWindowId = 'all' | '1h' | '4h' | '24h' | '7d'

export const BAZAAR_WINDOWS: readonly BazaarWindowId[] = Object.freeze(['all', '1h', '4h', '24h', '7d'])

/** 舆情流水列表最多展示 60 条；取数先拉 100 条候选池（读口上限），再在本地做来源保底。 */
export const BAZAAR_NEWS_LIST_LIMIT = 60
export const BAZAAR_NEWS_QUERY_LIMIT = 100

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
  /** 已持续天数（0 起）；缺省表示算不出，不显示「新 / 已持续 N 天」。 */
  persistedDays?: number
}>

/** 热点持续标记文案：≥1 天「已持续 N 天」，不足 1 天「新」；算不出（缺省）返回 null 不占位。 */
export function bazaarHotPersistenceText(persistedDays: number | undefined, t: BazaarResolveText): string | null {
  if (persistedDays === undefined) return null
  return persistedDays >= 1 ? t(bazaarKey('hot.persistedDays'), { n: persistedDays }) : t(bazaarKey('hot.newBadge'))
}

/** 热点展示范围：按原榜真实 rank 升序返回全部（并列按 url/tag 稳定；不设自设条数上限）。 */
export function bazaarTopHotTopics(items: readonly BazaarHotTopic[]): readonly BazaarHotTopic[] {
  return [...items].sort((left, right) =>
    left.rank - right.rank
    || (left.url ?? '').localeCompare(right.url ?? '')
    || left.tag.localeCompare(right.tag))
}

/** 热点选中的稳定话题身份（不只靠 rank：同 rank 换题不继承、同话题换 rank 跟随）。 */
export function bazaarHotTopicKey(hot: Readonly<Pick<BazaarHotTopic, 'url' | 'tag'>>): string {
  return `${hot.url ?? ''}\u0000${hot.tag}`
}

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
  /** 真实读口的显式判读态（仅收录 / 已判）；旧静态夹具可缺。 */
  judgmentState?: 'judged' | 'admission-only'
  /** 列表行自动分析状态（读口可选字段）：无值/未知不出 tag，不造「分析失败」。 */
  autoAnalysis?: NewsSentimentAutoAnalysisView
  /** 分析结论读口四态；`none` 不画，`empty`（已发布但投影无可画块）画玻璃卡提示，`failed` 落块级错误。 */
  analysisState?: 'available' | 'none' | 'empty' | 'failed'
  analysisFailureReason?: string
  /** 分析投影里已翻成人话的事件类（与列表事件类码不同）。 */
  extractedEventKind?: string | null
  checks?: readonly BazaarNewsCheck[]
}>

/**
 * 舆情流水列表构成（产品口径）：所选窗口内，**每个有判定行的来源保底保留其最新一条**
 * （只在窗口内无条时缺席），其余名额按发布时间新→旧补满 60，总数不超过 60，顺序仍是时间新→旧。
 * 输入是候选池（可能含为保底额外补查的低频源最新一条）；重复 id 去重。
 */
export function selectBazaarNewsItems(
  candidates: readonly BazaarNewsItem[],
  limit: number = BAZAAR_NEWS_LIST_LIMIT
): readonly BazaarNewsItem[] {
  const seen = new Set<string>()
  const sorted = candidates
    .filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
  // 每个来源在窗口内的最新一条（sorted 已按时间降序，首次出现即最新）。
  const guaranteedIds = new Set<string>()
  const seenSources = new Set<string>()
  for (const item of sorted) {
    if (seenSources.has(item.source)) continue
    seenSources.add(item.source)
    guaranteedIds.add(item.id)
  }
  if (guaranteedIds.size >= limit) {
    // 来源数达到上限时仍保持总数 60，按时间取前 60 个来源的保底条目。
    const out: BazaarNewsItem[] = []
    for (const item of sorted) {
      if (out.length >= limit) break
      if (guaranteedIds.has(item.id)) out.push(item)
    }
    return out
  }
  const out: BazaarNewsItem[] = []
  let fillers = 0
  const fillerBudget = limit - guaranteedIds.size
  for (const item of sorted) {
    if (out.length >= limit) break
    if (guaranteedIds.has(item.id)) {
      out.push(item)
    } else if (fillers < fillerBudget) {
      out.push(item)
      fillers += 1
    }
  }
  return out
}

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
  | Readonly<{ kind: 'blogger'; item: BloggerPostView }>

export type BazaarSelection =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'hot'; rank: number; hotKey: string }>
  | Readonly<{ kind: 'news'; id: string }>
  | Readonly<{ kind: 'blogger'; id: string }>

/**
 * 当前榜刷新后的选中校正（只处理热点选中）：加载中/读失败不算淘汰、不清选中；
 * 已淘汰 → 回退首条可用项；同话题换 rank 跟随；同 rank 换题因身份不同不继承。
 */
export function bazaarNextSelectionAfterHotRefresh(input: Readonly<{
  selection: BazaarSelection
  hotState: 'loading' | 'available' | 'empty' | 'unavailable'
  hotSorted: readonly BazaarHotTopic[]
  newsState: 'loading' | 'available' | 'empty' | 'unavailable'
  newsSorted: readonly BazaarNewsItem[]
}>): BazaarSelection | undefined {
  const selection = input.selection
  if (selection.kind !== 'hot' || input.hotState !== 'available') return undefined
  const current = input.hotSorted.find((hot) => bazaarHotTopicKey(hot) === selection.hotKey)
  if (current !== undefined) {
    return current.rank === selection.rank
      ? undefined
      : { kind: 'hot', hotKey: selection.hotKey, rank: current.rank }
  }
  const firstNews = input.newsState === 'available' ? input.newsSorted[0] : undefined
  if (firstNews !== undefined) return { kind: 'news', id: firstNews.id }
  const firstHot = input.hotSorted[0]
  if (firstHot !== undefined) return { kind: 'hot', hotKey: bazaarHotTopicKey(firstHot), rank: firstHot.rank }
  return { kind: 'none' }
}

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

/** 热点详情的事件类：`other` 也显示「其他」（按 v2）。 */
export function bazaarHotKindText(eventKind: string | null | undefined, resolveText: BazaarResolveText): string {
  return bazaarEventKindText(eventKind, resolveText)
}

const SOURCE_KEYS: Readonly<Record<string, string>> = Object.freeze({
  'sec-rss': 'secRss',
  'coindesk-rss': 'coindeskRss',
  'binance-announcements': 'binanceAnnouncements',
  'binance-square-news': 'binanceSquareNews',
  'blockbeats-newsflash': 'blockbeatsNewsflash',
  'okx-latest-announcements': 'okxLatestAnnouncements',
  'federal-reserve-rss': 'federalReserveRss',
  'cftc-rss': 'cftcRss',
  'x-articles': 'xArticles'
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

export type BazaarAnalysisTagTone = 'published' | 'queued' | 'running' | 'not-triggered' | 'no-record'

export type BazaarAnalysisTag = Readonly<{
  tone: BazaarAnalysisTagTone
  label: string
  /** 仅 `not-triggered` 带原因，供 hover（title）；其他态为 null。 */
  title: string | null
  /** 读屏名；始终带「分析状态：」前缀，`not-triggered` 带原因。 */
  aria: string
}>

/**
 * 列表行自动分析状态 → 五态 tag view（产品终审 §十）：
 * `published` 已分析 / `pending` + `running` 正在分析 / `pending` 其他 已排上队 /
 * `not-triggered` 未触发（原因只在 title 与 aria） / `no-record` 没有触发记录。
 * 无值或未知态返回 null（不渲染、不留位、不造「分析失败」）。
 */
export function bazaarAnalysisTag(
  view: NewsSentimentAutoAnalysisView | undefined,
  resolveText: BazaarResolveText
): BazaarAnalysisTag | null {
  if (view === undefined) return null
  const labelOf = (key: string): string => resolveText(bazaarKey(`analysisState.label.${key}`))
  if (view.state === 'published') {
    const label = labelOf('published')
    return { tone: 'published', label, title: null, aria: resolveText(bazaarKey('analysisState.aria'), { state: label }) }
  }
  if (view.state === 'pending') {
    const running = view.runStatus === 'running'
    const label = labelOf(running ? 'running' : 'queued')
    return {
      tone: running ? 'running' : 'queued',
      label,
      title: null,
      aria: resolveText(bazaarKey('analysisState.aria'), { state: label })
    }
  }
  if (view.state === 'no-record') {
    const label = labelOf('noRecord')
    return { tone: 'no-record', label, title: null, aria: resolveText(bazaarKey('analysisState.aria'), { state: label }) }
  }
  if (view.state !== 'not-triggered') return null
  const label = labelOf('notTriggered')
  const unknown = resolveText(bazaarKey('analysisState.reasonUnknown'))
  let reason = unknown
  if (view.reasonCode !== undefined && view.reasonCode !== '') {
    const key = bazaarKey(`analysisState.reasons.${view.reasonCode}`)
    const text = resolveText(key)
    // 查不到码（解析器原样返回完整键或去掉 bazaar 前缀的键）落兜底；原始 reasonCode 不上屏。
    const stripped = key.startsWith(`${BAZAAR_KEY_BASE}.`) ? key.slice(BAZAAR_KEY_BASE.length + 1) : key
    if (text !== key && text !== stripped && text !== '') reason = text
  }
  return {
    tone: 'not-triggered',
    label,
    title: resolveText(bazaarKey('analysisState.withReason'), { state: label, reason }),
    aria: resolveText(bazaarKey('analysisState.ariaWithReason'), { state: label, reason })
  }
}

/** 情报条顺序：按发布时间降序的舆情、按 rank 升序的热点、已加载的博主帖交替（news0, hot0, blogger0, news1, ...）。 */
export function buildBazaarDeckItems(
  newsSorted: readonly BazaarNewsItem[],
  hotSorted: readonly BazaarHotTopic[],
  bloggers: readonly BloggerPostView[] = []
): readonly BazaarDeckItem[] {
  const items: BazaarDeckItem[] = []
  const total = Math.max(newsSorted.length, hotSorted.length, bloggers.length)
  for (let index = 0; index < total; index += 1) {
    const news = newsSorted[index]
    if (news !== undefined) items.push(Object.freeze({ kind: 'news' as const, item: news }))
    const hot = hotSorted[index]
    if (hot !== undefined) items.push(Object.freeze({ kind: 'hot' as const, item: hot }))
    const blogger = bloggers[index]
    if (blogger !== undefined) items.push(Object.freeze({ kind: 'blogger' as const, item: blogger }))
  }
  return Object.freeze(items)
}

export function formatBazaarNumber(value: number | null | undefined, locale: string): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  try {
    return new Intl.NumberFormat(locale).format(value)
  } catch {
    return String(value)
  }
}
