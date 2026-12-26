import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_CONTRACT_POLICY,
  type AnalysisRun,
  type EventGroup,
  type MarketAnalysisContextAvailable
} from '@capabilities/briefing/browser'
import type { NewsPolarity, NewsSentimentQuery, NewsSentimentSymbol } from '../schema/newsSentiment'
import type { NewsSentimentView } from '../contracts/newsSentimentUiContracts'
import { appendAnalysisEventEvidence, type EvidenceExcerptQuery } from './analysisEventEvidence'
import { instantForWallClock, wallClockAt } from '@platform/time/timeZoneClock'

/**
 * 重点舆情进入自动分析。
 *
 * 读者在「Key sentiment」里看的就是这份列表，但冻结快照过去只带恐惧贪婪指数和事件锚点的
 * 一条新闻摘要，模型看不到当天真正的舆情。这里把**上次生成开始到现在**新增的非中性舆情
 * 作为 `sentiment` 域事实写进快照：窗口从上次分析开始，所以相邻两次结论不会重复同一条新闻；
 * 中性条目被过滤（它们多数不改变判断）；每条都通过 `appendAnalysisEventEvidence` 的同一套
 * 可见性与脱敏校验，带上可引用的 evidenceRef。
 *
 * 窗口起点还有一条硬下界：**理论上的上一次盘口**。酉鸡新档每天 08:00 单次定调（读者时区），
 * 即使应用关了几天、上次真正发布是三天前，舆情也不能向更早回溯——那一段本来就该由已经错过的
 * 分析负责，而不是堆进这一次结论。
 */
export const analysisNewsSentimentPolicy = Object.freeze({
  maximumItems: 20,
  /** 盘口解析失败时的兜底跨度：与每日 08:00 单档的最大间隔（24 小时）一致。 */
  fallbackLookbackMs: 24 * 60 * 60 * 1_000
})

export type AnalysisNewsSentimentQuery = Readonly<{
  query: (input: NewsSentimentQuery) => Promise<NewsSentimentView>
}>

export type NewsSentimentWindowResolution = Readonly<{
  /** Earliest occurrence time allowed: the previous session slot. */
  windowStartMs: number
  /** Earliest score time allowed: the later of the previous generation and that slot. */
  scoredSinceMs: number
  window: NewsSentimentQuery['window']
}>

/**
 * Two boundaries, because publication and scoring are two different clocks.
 *
 * The occurrence boundary is the previous session slot: an app that was closed for three days
 * must not pour three days of headlines into one conclusion. The visibility boundary is the
 * previous generation: `newsSentiment.query` only returns rows whose *score* was visible at
 * `asOf`, so a headline published just before the previous run but scored just after it was
 * absent from that run. Comparing publication time against the run start lost it forever, because
 * `publishedAt > since` can never become true again. Comparing score time instead picks it up on
 * the next run — and the same comparison is what keeps an already-analysed headline out.
 */
export function resolveNewsSentimentWindow(
  asOf: string,
  since: string | undefined,
  timeZone: string
): NewsSentimentWindowResolution {
  const asOfMs = Date.parse(asOf)
  const floorMs = previousDailyOpenMs(asOfMs, timeZone)
  const windowStartMs = Number.isFinite(floorMs) ? floorMs : asOfMs - analysisNewsSentimentPolicy.fallbackLookbackMs
  const sinceMs = since ? Date.parse(since) : Number.NaN
  const scoredSinceMs = Math.min(asOfMs, Number.isFinite(sinceMs) ? Math.max(sinceMs, windowStartMs) : windowStartMs)
  const span = Math.max(0, asOfMs - windowStartMs)
  const window: NewsSentimentQuery['window'] = span <= 60 * 60 * 1_000 ? '1h'
    : span <= 4 * 60 * 60 * 1_000 ? '4h'
      : span <= 24 * 60 * 60 * 1_000 ? '24h'
        : '7d'
  return { windowStartMs, scoredSinceMs, window }
}

/**
 * The most recent daily 08:00 open strictly before `asOf`, in the reader's time zone.
 *
 * Strictly before: a run serving the 08:00 open must look back to the previous day's 08:00, not
 * to the instant it is already standing on (which would leave it with an empty news window).
 * Any other instant looks back to the most recent daily 08:00 already passed (today's 08:00 if
 * `asOf` is after it, otherwise yesterday's). DST is handled by `instantForWallClock`.
 */
function previousDailyOpenMs(asOfMs: number, timeZone: string): number {
  if (!Number.isFinite(asOfMs)) return Number.NaN
  const wall = wallClockAt(asOfMs, timeZone)
  if (wall === null) return Number.NaN
  const openOf = (year: number, month: number, day: number): number | undefined => {
    const at = instantForWallClock({ timeZone, year, month, day, hour: 8 })
    return at === null ? undefined : at.getTime()
  }
  const today = openOf(wall.year, wall.month, wall.day)
  if (today !== undefined && today < asOfMs) return today
  // Previous calendar day in the reader's time zone (Date.UTC normalizes month/year rollover).
  const previousDay = new Date(Date.UTC(wall.year, wall.month - 1, wall.day - 1))
  const previous = openOf(previousDay.getUTCFullYear(), previousDay.getUTCMonth() + 1, previousDay.getUTCDate())
  return previous ?? Number.NaN
}

export type AppendNewsSentimentInput = Readonly<{
  asOf: string
  /** 读者时区：新闻窗口的盘口下界按它换算。 */
  timeZone: string
  /** 上一次分析开始的时间；缺省（或早于理论盘口）时由盘口下界决定。 */
  since?: string
}>

/**
 * The run start the sentiment window should continue from.
 *
 * The latest *published* run wins regardless of which event group it belonged to: the reader's
 * complaint was that the same news was analysed twice. A failed or still-running run must not move
 * the boundary, and with no published run the previous snapshot of this group is the best boundary;
 * the session-slot floor in `resolveNewsSentimentWindow` still caps how far back it may reach.
 */
export function newsSentimentSince(
  runs: readonly Pick<AnalysisRun, 'status' | 'startedAt' | 'queuedAt' | 'completedAt'>[],
  previousSnapshotAsOf?: string
): string | undefined {
  const published = runs
    .filter(run => run.status === 'succeeded')
    .sort((left, right) => (right.completedAt ?? right.queuedAt).localeCompare(left.completedAt ?? left.queuedAt))[0]
  return published?.queuedAt ?? published?.startedAt ?? previousSnapshotAsOf
}

/**
 * Appends the key sentiment as citable facts.
 *
 * Reuses the event-evidence path on purpose: the visibility, redaction, revision and excerpt-hash
 * rules must be the same ones the anchor news already goes through. Those facts are then re-labelled
 * as `news-sentiment` with the scored polarity and strength, which is what the model needs to weigh
 * them; the underlying evidence ref keeps the excerpt for audit.
 */
export async function appendAnalysisNewsSentiment(
  context: MarketAnalysisContextAvailable,
  query: EvidenceExcerptQuery,
  reader: AnalysisNewsSentimentQuery | undefined,
  input: AppendNewsSentimentInput,
  /**
   * The same revision guard the anchor path uses: an item revised after the cutoff may still be
   * "visible as of", but its current title is not what the analysis was written against.
   */
  listRevisions?: () => readonly { itemId: string; detectedAt: string }[]
): Promise<MarketAnalysisContextAvailable> {
  if (!reader) return withCaveat(context, MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentUnavailable)

  const { windowStartMs, scoredSinceMs, window } = resolveNewsSentimentWindow(input.asOf, input.since, input.timeZone)
  let view: NewsSentimentView
  try {
    view = await reader.query({ asOf: input.asOf, window, scope: 'market', direction: 'all', limit: 100 })
  } catch {
    return withCaveat(context, MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentUnavailable)
  }
  if (view.state !== 'available') {
    // An empty or unavailable window carries no new 舆情: an empty window is normal between two
    // analyses, an unavailable store is the only case the reader is told about.
    return view.state === 'unavailable'
      ? withCaveat(context, MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentUnavailable)
      : context
  }

  const asOfMs = Date.parse(input.asOf)
  const selected = view.items
    .filter(item => item.polarity !== 'neutral')
    .filter(item => {
      const publishedAt = Date.parse(item.publishedAt)
      const scoredAt = Date.parse(item.scoredAt)
      return Number.isFinite(publishedAt) && publishedAt > windowStartMs && publishedAt <= asOfMs &&
        Number.isFinite(scoredAt) && scoredAt > scoredSinceMs
    })
    .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
    .slice(0, analysisNewsSentimentPolicy.maximumItems)
  // 读到了、但这一窗口里没有新的强故事：这是「确实没有」，不是「拿不到」——两者混成一句，
  // 读者会把安静的市场读成坏掉的库（Chief 2026-12-07）。
  if (selected.length === 0) return withCaveat(context, MARKET_ANALYSIS_CONTEXT_CAVEATS.newsSentimentNoneInWindow)

  const before = new Set(context.facts.map(fact => fact.factId))
  const withEvidence = await appendAnalysisEventEvidence(
    context,
    { eventRefs: selected.map(item => item.itemId), groupType: 'sentiment' } satisfies Pick<EventGroup, 'eventRefs' | 'groupType'>,
    query,
    listRevisions
  )
  const byItemId = new Map(selected.map(item => [item.itemId, item]))
  const facts = withEvidence.facts.map(fact => {
    if (before.has(fact.factId) || fact.metric !== 'event-excerpt' || !fact.subject) return fact
    const item = byItemId.get(fact.subject)
    if (!item) return fact
    return {
      ...fact,
      metric: 'news-sentiment',
      // `appendAnalysisEventEvidence` keys the subject by the pipeline item id, which the model
      // must never read. A sentiment row is about an asset or the market, which is what the
      // readable vocabulary already has words for.
      subject: sentimentSubject(item),
      value: composeFactValue(item),
      // A news item can explain a judgement but never a market reaction: `isMarketReactionFact`
      // reads these two fields, so the analysis cannot claim a price move from a headline.
      freshness: asOfMs - Date.parse(item.publishedAt) <= analysisNewsSentimentPolicy.fallbackLookbackMs ? 'fresh' as const : 'stale' as const,
      // 同上：缺席不写。窗口事实与触发事实走同一条规矩，别一个写 0 一个不写。
      ...(typeof item.confidence === 'number' ? { confidence: Math.max(0, Math.min(1, item.confidence / 100)) } : {}),
      comparability: 'not-comparable' as const
    }
  })
  return { ...withEvidence, facts }
}

/**
 * The fact value is frozen before the run's prose language is known, so it carries the
 * language-neutral polarity key and English field names rather than Chinese words. The prompt
 * tells the model to translate input names into its own language; a Chinese label baked here
 * would leave an English conclusion quoting 「看空」.
 */
/** 合成一条舆情事实的值时最少要有的字段；窗口事实与触发项事实共用同一套写法。 */
export type ComposableSentimentItem = Readonly<{
  polarity: NewsPolarity
  /** 2026-12-13 起评分链停写：缺席就不印强度那一段，不写假数。 */
  strength?: number
  /** 可选：问不到就不印那一段。 */
  confidence?: number
  symbols: readonly NewsSentimentSymbol[]
  title: string
  displayTitle?: string
}>

export function composeFactValue(item: ComposableSentimentItem, quote?: string): string {
  const title = item.displayTitle ?? item.title
  // 置信缺席就整段不印（用户 2026-12-08「问不到就 NULL，不许填假数」）：`confidence 0%` 会读成
  // 「模型说完全不可信」，那是另一句话。
  const confidence = typeof item.confidence === 'number' ? ` · confidence ${Math.round(item.confidence)}%` : ''
  // 强度停写后缺席：整段不印，绝不写成 `strength undefined/5`。
  const strength = typeof item.strength === 'number' ? ` · strength ${item.strength}/5` : ''
  const head = `${item.polarity}${strength}${confidence}｜${title.slice(0, MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelFieldCharacters)}`
  // 源摘录只在有、且与标题不同时追加：规则引擎的摘录就是标题截断，重复两遍只是噪音。
  const trimmed = quote?.trim() ?? ''
  if (!trimmed || trimmed === title.trim()) return head
  return `${head}｜${trimmed.slice(0, MARKET_ANALYSIS_CONTRACT_POLICY.maximumModelFieldCharacters)}`
}

/** The asset a headline is about, or the market when it names none of the two we track. */
export function sentimentSubject(item: Pick<ComposableSentimentItem, 'symbols'>): string {
  return item.symbols.find(symbol => symbol === 'BTC' || symbol === 'ETH') ?? 'market'
}

function withCaveat(context: MarketAnalysisContextAvailable, caveat: string): MarketAnalysisContextAvailable {
  return context.caveats.includes(caveat) ? context : { ...context, caveats: [...context.caveats, caveat] }
}
