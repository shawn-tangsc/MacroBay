import { getIntelligenceSourceDefinition } from '../application/sourceCatalog'
import { aggregateSentimentSignals } from '../application/sentimentScoring'
import type { IntelligencePipeline } from '../application/intelligencePipeline'
import type { SentimentSignalInput } from '../schema/intelligenceSentiment'
import {
  NEWS_SENTIMENT_CAVEATS,
  NEWS_SENTIMENT_WINDOW_MS,
  isNewsSentimentAggregateWindow,
  type NewsPolarity,
  type NewsSentimentAggregateWindow,
  type NewsSentimentQuery,
  type NewsSentimentRecord,
  type NewsSentimentSourceReadiness,
  type NewsSentimentSymbol,
  type NewsSentimentWindow
} from '../schema/newsSentiment'
import type { NewsSentimentStore } from './newsSentimentStore'
import type { NewsBodyTranslationRecord } from '../schema/newsSentiment'
import { isRoutineNewsNotice } from './newsSentimentRules'
import { isAdmittedNewsItem } from './newsSentimentAdmission'
import type { NewsSentimentAutoAnalysisRead, NewsSentimentAutoAnalysisView } from './newsSentimentAutoAnalysis'
import { logQueryUnavailable } from './newsSentimentQueryDiagnostics'

type TranslationReader = {
  resolveDisplayTexts: (input: {
    itemIds: string[]
    textMode?: 'translated' | 'original'
  }) => Promise<Record<string, { title?: string; status?: string; titleLocale?: string } | undefined>>
}

export type NewsSentimentItemView = {
  itemId: string
  title: string
  displayTitle?: string
  /** The language `displayTitle` was translated into; absent means unknown, never "same as the edition". */
  titleLocale?: string
  sourceId: string
  sourceName: string
  url?: string
  publishedAt: string
  scoredAt: string
  polarity: NewsPolarity
  strength: number
  confidence: number
  symbols: NewsSentimentSymbol[]
  reasonCode: string
  evidenceQuote?: string
  engine: 'model' | 'rules'
  modelRef?: string
  promptVersion?: string
  caveats: string[]
  bodyTranslationState?: 'translated' | 'failed' | 'missing'
  /**
   * 这条新闻的**自动分析**到哪一步、没跑是因为哪一条（用户 2026-11-27 定）。被模块闸拒的新闻
   * 没有运行记录，时间轴上没有它那一行，所以解释落在卡片上；`not-triggered` 才带原因码。
   *
   * 没有记录时整个字段缺省——「不知道它为什么没跑」不许印成「未触发」。
   */
  autoAnalysis?: NewsSentimentAutoAnalysisView
}

export type NewsSentimentView = {
  state: 'available' | 'empty' | 'unavailable'
  asOf: string
  generatedAt: string
  window: NewsSentimentWindow
  summary?: {
    label: 'positive' | 'negative' | 'neutral' | 'mixed'
    score: number
    itemCount: number
    directionalCount: number
    neutralCount: number
    sourceBreakdown: Record<string, number>
    latestItemAt?: string
    engineMix: { model: number; rules: number }
    lastScoredAt?: string
  }
  items: NewsSentimentItemView[]
  /** Every source with rows in this window, before direction/source filters or routine filtering. */
  availableSources?: { sourceId: string; sourceName: string }[]
  caveats: string[]
  /**
   * What the four sources behind the feed are doing, so the card can name the cause of an empty
   * window instead of printing "no data" for five different situations. Absent when the reader did
   * not wire one; the card then falls back to the window-only wording.
   */
  readiness?: NewsSentimentSourceReadiness
  /**
   * The newest judgment on record at `asOf`, whatever window was asked for. Two readers share this
   * one value on purpose: the `stale` empty state ("nothing in this window, something earlier") and
   * the card's age badge ("what you are looking at is already old").
   */
  latestKnownItemAt?: string
  /**
   * 窗口内有新闻、但**一条判定都没有**的条数（2026-11-18）。
   *
   * 只有它才能把「这段时间没有相关消息」与「有新条目、但都还没判」分开：两者在界面上都是空列表，
   * 但一个是事实、另一个是我们没判出来。为 0 或没有该栏时，卡片只按原来那几种原因说话。
   */
  unjudgedInWindow?: number
  /**
   * 为什么没判出来：模型没开、模型不可用，还是不好说（例如评分轮次还没跑到）。只用于空态那句
   * 「为什么空」，不参与任何判定。
   */
  unjudgedCause?: 'model-off' | 'model-unavailable'
}

export type NewsSentimentItemDetail = NewsSentimentItemView & {
  bodyExcerpt?: string
  translatedBodyExcerpt?: string
  asOf: string
}

/**
 * 读时聚合：窗口在查询时计算，不落物化表。打分复用既有 `aggregateSentimentSignals`，
 * 因此 recency decay、scope 权重与 mixed 判定只有一份实现（设计 154 §8.2）。
 */

export function createNewsSentimentQuery(deps: {
  store: Pick<NewsSentimentStore, 'listLatestSentiment' | 'getLatestSentiment' | 'getDocument'>
  pipeline: Pick<IntelligencePipeline, 'listItems'>
  translation?: TranslationReader
  getDisplayLocale?: () => Promise<string>
  bodyTranslation?: {
    get: (itemId: string, targetLocale?: string) => NewsBodyTranslationRecord | undefined
  }
  /** Optional: a source status that cannot be read must not fail the news read itself. */
  readSourceReadiness?: (asOf: string) => Promise<NewsSentimentSourceReadiness>
  /** 模型现在能不能判：只给空态那句「为什么空」用。读不到就不说原因，不猜。 */
  readJudgingState?: () => Promise<'ready' | 'model-off' | 'model-unavailable'>
  /**
   * 自动分析状态读口（可选）：按归并键取这一件事的账本与运行记录，回答「没跑是因为哪一条」。
   *
   * 不给就整块不出现——今天还没有生产者投候选时它本来就没有记录，界面也不该编一个原因。
   * 读失败同样不出现：少一行解释，胜过把「不知道」印成「未触发」。
   */
  readAutoAnalysis?: NewsSentimentAutoAnalysisRead
  now: () => string
}) {
  return {
    async query(input: NewsSentimentQuery): Promise<NewsSentimentView> {
      const asOf = normalizeAsOf(input.asOf)
      const window = input.window
      const generatedAt = deps.now()
      if (!asOf || !NEWS_SENTIMENT_WINDOW_MS[window]) {
        // 入参问题与读库失败必须分开说（2026-12-02：面板只回「暂时不可用」，日志一点痕迹没有）。
        logQueryUnavailable('query-invalid-input', { asOf: input.asOf, window })
        return { state: 'unavailable', asOf: input.asOf, generatedAt, window, items: [], caveats: [NEWS_SENTIMENT_CAVEATS.queryFailed] }
      }

      try {
        const displayLocale = await deps.getDisplayLocale?.()
        const readiness = await readReadiness(deps.readSourceReadiness, asOf)
        const from = new Date(Date.parse(asOf) - NEWS_SENTIMENT_WINDOW_MS[window]).toISOString()
        const rows = deps.store.listLatestSentiment({ from, to: asOf, limit: 500 })
        const itemsById = new Map(deps.pipeline.listItems().map((item) => [item.itemId, item]))
        const scopedRows = rows
          .filter((row) => {
            const item = itemsById.get(row.itemId)
            if (!item) return false
            return !isRoutineNewsNotice({ title: item.title, polarity: row.polarity, strength: row.strength })
          })
          .filter((row) => matchesScope(row, input.scope))
        // 来源筛选项 = 「这段窗口里出过判定行的源」∪「开着的舆情源」。两条都要读：
        // 一个开着的源今天恰好没有条目（Fed 那种一天几篇的源很常见），读者仍要能选中它去看空态；
        // 而配置里已经关掉、行还在的源也不能从选项里消失（否则历史条目选不出来）。
        const sourceNames = (sourceIds: readonly string[]) => sourceIds.map((sourceId) => ({
          sourceId,
          sourceName: getIntelligenceSourceDefinition(sourceId)?.displayName ?? sourceId
        }))
        const availableSources = [
          ...new Map([
            ...sourceNames(readiness?.enabledSourceIds ?? []),
            ...sourceNames(scopedRows.map((row) => row.sourceId))
          ].map((source) => [source.sourceId, source.sourceName])).entries()
        ].map(([sourceId, sourceName]) => ({ sourceId, sourceName })).sort((left, right) => left.sourceName.localeCompare(right.sourceName))
        const visible = scopedRows
          .filter((row) => !input.direction || input.direction === 'all' || row.polarity === input.direction)
          .filter((row) => !input.sourceId || row.sourceId === input.sourceId)
          .sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
          .slice(0, Math.max(1, Math.min(input.limit ?? 100, 100)))

        // One reading for both purposes: the stale state ("this window has nothing, but something
        // earlier did") and the card's age badge must never come from two different places, or one
        // says "5 minutes ago" while the other says "3 hours".
        const latestKnownItemAt = deps.store.listLatestSentiment({ from: EPOCH_ISO, to: asOf, limit: 1 })[0]?.publishedAt

        if (visible.length === 0) {
          // An empty window still has to say whether anything ever arrived: without this the card
          // cannot tell "quiet period" from "the feed stopped hours ago".
          //
          // 2026-11-18 起还有第二种空：**有新闻、但都还没判定**（规则没命中就不写判定行）。
          // 两者在界面上都是空列表，但一句「这段时间没有相关消息」在后者是假话。
          const unjudgedInWindow = countUnjudgedInWindow({ itemsById, from, to: asOf, store: deps.store, scope: input.scope })
          const judging = unjudgedInWindow > 0 ? await readJudgingState(deps.readJudgingState) : undefined
          return {
            state: 'empty',
            asOf,
            generatedAt,
            window,
            items: [],
            availableSources,
            caveats: [NEWS_SENTIMENT_CAVEATS.emptyWindow],
            ...(readiness ? { readiness } : {}),
            ...(latestKnownItemAt ? { latestKnownItemAt } : {}),
            ...(unjudgedInWindow > 0 ? { unjudgedInWindow } : {}),
            ...(judging === 'model-off' || judging === 'model-unavailable' ? { unjudgedCause: judging } : {})
          }
        }
        const itemIds = visible.map((row) => row.itemId)
        const translations = await readTranslations(deps.translation, itemIds)
        const autoAnalysis = await readAutoAnalysisStates(deps.readAutoAnalysis, visible, asOf)
        const items = visible.map((row) => {
          const body = deps.bodyTranslation?.get(row.itemId, displayLocale)
          const auto = row.storyKey === undefined ? undefined : autoAnalysis.get(row.storyKey)
          return {
            ...toItemView(row, itemsById.get(row.itemId), translations[row.itemId]),
            ...(body?.titleText ? { displayTitle: body.titleText, titleLocale: displayLocale } : {}),
            ...(auto === undefined ? {} : { autoAnalysis: auto }),
            bodyTranslationState: (body?.state === 'translated' || body?.state === 'failed' ? body.state : 'missing') as NewsSentimentItemView['bodyTranslationState']
          }
        })
        // Only windows the existing aggregate can express get a summary. 7d and all have no
        // horizon, and guessing one would publish a number the list contradicts.
        const aggregate = isNewsSentimentAggregateWindow(window)
          ? aggregateView(visible, itemsById, input, asOf, window)
          : undefined
        const caveats = [...new Set(visible.flatMap((row) => row.caveats))]

        return {
          state: 'available',
          asOf,
          generatedAt,
          window,
          ...(aggregate ? { summary: {
            label: aggregate.label,
            score: aggregate.score,
            itemCount: visible.length,
            directionalCount: aggregate.directionalCount,
            neutralCount: visible.filter((row) => row.polarity === 'neutral').length,
            sourceBreakdown: aggregate.sourceBreakdown,
            ...(visible[0]?.publishedAt ? { latestItemAt: visible[0].publishedAt } : {}),
            engineMix: {
              model: visible.filter((row) => row.engine === 'model').length,
              rules: visible.filter((row) => row.engine === 'rules').length
            },
            lastScoredAt: visible.map((row) => row.scoredAt).sort().at(-1)
          } } : {}),
          items,
          availableSources,
          ...(readiness ? { readiness } : {}),
          ...(latestKnownItemAt ? { latestKnownItemAt } : {}),
          caveats
        }
      } catch (error) {
        // 读口没挂上／SQL 失败／依赖缺失都落这一支：把名字打出来。
        logQueryUnavailable('query-threw', { window, error: error instanceof Error ? `${error.name}:${error.message}` : String(error) })
        return { state: 'unavailable', asOf: input.asOf, generatedAt, window, items: [], caveats: [NEWS_SENTIMENT_CAVEATS.queryFailed] }
      }
    },

    async getItem(input: { itemId: string; asOf: string }): Promise<NewsSentimentItemDetail | undefined> {
      const asOf = normalizeAsOf(input.asOf)
      if (!asOf) return undefined
      const row = deps.store.getLatestSentiment(input.itemId, asOf)
      if (!row) return undefined
      const item = deps.pipeline.listItems().find((entry) => entry.itemId === input.itemId)
      if (!item) return undefined
      const translations = await readTranslations(deps.translation, [input.itemId])
      const document = deps.store.getDocument(input.itemId)
      const displayLocale = await deps.getDisplayLocale?.()
      const body = deps.bodyTranslation?.get(input.itemId, displayLocale)
      const translatedBody = body?.bodyText
      const bodyTitle = body?.titleText
      return {
        ...toItemView(row, item, translations[input.itemId]),
        ...(bodyTitle ? { displayTitle: bodyTitle, titleLocale: displayLocale } : {}),
        ...(document?.state === 'available' && document.bodyText
          ? { bodyExcerpt: document.bodyText.slice(0, 8_000) }
          : {}),
        ...(translatedBody ? { translatedBodyExcerpt: translatedBody.slice(0, 8_000) } : {}),
        asOf
      }
    }
  }
}

function aggregateView(
  rows: NewsSentimentRecord[],
  itemsById: Map<string, { sourceCategory?: string; sourceTrust?: string }>,
  input: NewsSentimentQuery,
  asOf: string,
  window: NewsSentimentAggregateWindow
) : { label: NonNullable<NewsSentimentView['summary']>['label']; score: number; directionalCount: number; sourceBreakdown: Record<string, number> } {
  const scopeType = input.scope === 'BTC' || input.scope === 'ETH' ? 'symbol' : 'crypto-market'
  const scopeKey = scopeType === 'symbol' ? input.scope! : 'global'
  const signals = rows.map((row) => toSignal(row, itemsById.get(row.itemId), scopeType, scopeKey, window))
  const aggregate = aggregateSentimentSignals(
    { scopeType, scopeKey, horizon: window, signals },
    Date.parse(asOf)
  )
  return {
    label: aggregate.aggregateLabel,
    score: round(aggregate.aggregateScore),
    directionalCount: aggregate.signalCount,
    sourceBreakdown: parseRecord(aggregate.sourceGroupBreakdownJson)
  }
}

function toSignal(
  row: NewsSentimentRecord,
  item: { sourceCategory?: string; sourceTrust?: string } | undefined,
  scopeType: 'crypto-market' | 'symbol',
  scopeKey: string,
  window: NewsSentimentAggregateWindow
): SentimentSignalInput {
  return {
    signalId: `news:${row.itemId}:${scopeType}:${scopeKey}:${window}`,
    itemId: row.itemId,
    scopeType,
    scopeKey,
    horizon: window,
    sourceGroup: item?.sourceCategory ?? row.sourceId,
    sentimentLabel: polarityToLabel(row.polarity),
    strength: row.strength,
    confidence: row.confidence,
    trustLevel: (item?.sourceTrust as 'high' | 'medium' | 'low' | undefined) ?? 'high',
    createdAt: row.publishedAt
  }
}

function toItemView(
  row: NewsSentimentRecord,
  item: { itemId: string; title: string; url?: string; sourceId: string } | undefined,
  translation: { title?: string; status?: string; titleLocale?: string } | undefined
): NewsSentimentItemView {
  const definition = getIntelligenceSourceDefinition(row.sourceId)
  return {
    itemId: row.itemId,
    title: item?.title ?? '',
    ...(translation?.status === 'translated' && translation.title
      ? {
        displayTitle: translation.title,
        // 只接受这一版认识的两种语言；别的一律不标，调用方按"不等于本期语言"处理。
        ...(translation.titleLocale === 'zh-CN' || translation.titleLocale === 'en-US' ? { titleLocale: translation.titleLocale } : {})
      }
      : {}),
    sourceId: row.sourceId,
    sourceName: definition?.displayName ?? row.sourceId,
    ...(item?.url ? { url: item.url } : {}),
    publishedAt: row.publishedAt,
    scoredAt: row.scoredAt,
    polarity: row.polarity,
    strength: row.strength,
    confidence: row.confidence,
    symbols: row.symbols,
    reasonCode: row.reasonCode,
    ...(row.evidenceQuote ? { evidenceQuote: row.evidenceQuote } : {}),
    engine: row.engine,
    ...(row.modelRef ? { modelRef: row.modelRef } : {}),
    ...(row.promptVersion ? { promptVersion: row.promptVersion } : {}),
    caveats: row.caveats
  }
}

/** Anything stored is newer than this; the empty read only needs "has any judgment ever existed". */
const EPOCH_ISO = '1970-01-01T00:00:00.000Z'

/**
 * The source status is context, never a reason to fail the list: a broken status read must leave the
 * items readable, and the card then says only what the window itself supports.
 */
async function readReadiness(
  reader: ((asOf: string) => Promise<NewsSentimentSourceReadiness>) | undefined,
  asOf: string
): Promise<NewsSentimentSourceReadiness | undefined> {
  if (!reader) return undefined
  try {
    return await reader(asOf)
  } catch {
    return undefined
  }
}

async function readTranslations(
  reader: TranslationReader | undefined,
  itemIds: string[]
): Promise<Record<string, { title?: string; status?: string; titleLocale?: string } | undefined>> {
  if (!reader) return {}
  try {
    return await reader.resolveDisplayTexts({ itemIds, textMode: 'translated' })
  } catch {
    return {}
  }
}

function matchesScope(row: NewsSentimentRecord, scope: NewsSentimentQuery['scope']): boolean {
  if (!scope || scope === 'market') return true
  return row.symbols.includes(scope)
}

function polarityToLabel(polarity: NewsPolarity): 'positive' | 'negative' | 'neutral' | 'mixed' {
  if (polarity === 'bullish') return 'positive'
  if (polarity === 'bearish') return 'negative'
  return polarity
}

function normalizeAsOf(value: string): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return undefined
  return new Date(parsed).toISOString()
}

function parseRecord(value: string | undefined): Record<string, number> {
  if (!value) return {}
  try {
    const parsed = JSON.parse(value) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>)
        .filter(([, entry]) => typeof entry === 'number' && Number.isFinite(entry))
        .map(([key, entry]) => [key, round(entry as number)])
    )
  } catch {
    return {}
  }
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

/**
 * 窗口内「有新闻、但一条判定都没有」的条数。
 *
 * 判据与评分用的是同一份准入（`isAdmittedNewsItem`）：一边加源、另一边还说「没有新闻」，
 * 空态那句就会从「未判定」退回假的「这段时间没有相关消息」。
 *
 * 例行公告不算「等着判」：它们就算判了也会被例行过滤挡掉，把它们算进来等于把「安静的一天」说成
 * 「我们没判」。这里只按标题判（`isRoutineNewsNotice` 的标题那一半），因为还没判定就没有方向可判。
 *
 * 只对全市场视角计数：按标的过滤时，未判定条目没有 symbols 可用，硬算会把别的标的算进来。
 */
function countUnjudgedInWindow(input: {
  itemsById: ReadonlyMap<string, { itemId: string; sourceId: string; summary?: string; title: string; publishedAt?: string }>
  from: string
  to: string
  store: Pick<NewsSentimentStore, 'getLatestSentiment'>
  scope?: NewsSentimentQuery['scope']
}): number {
  if (input.scope !== undefined && input.scope !== 'market') return 0
  let count = 0
  for (const item of input.itemsById.values()) {
    if (!isAdmittedNewsItem(item)) continue
    const publishedAt = item.publishedAt
    if (!publishedAt || publishedAt < input.from || publishedAt > input.to) continue
    if (isRoutineNewsNotice({ title: item.title, polarity: 'neutral', strength: 1 })) continue
    if (input.store.getLatestSentiment(item.itemId, input.to)) continue
    count += 1
  }
  return count
}

/** 模型现在能不能判；读不到就**不说原因**（宁可只说「还没有判定」，也不猜一个原因）。 */
async function readJudgingState(
  read: (() => Promise<'ready' | 'model-off' | 'model-unavailable'>) | undefined
): Promise<'ready' | 'model-off' | 'model-unavailable' | undefined> {
  if (!read) return undefined
  try {
    return await read()
  } catch {
    return undefined
  }
}

/**
 * 一次读回返回行里出现过的那些归并键的自动分析状态。
 *
 * 按**归并键**去重再读：同一件事的多条报道共用一个键，逐条读会把同一份账本查五六次。
 * 读口缺省、没有键、读失败，三种都返回空表——卡片少一行解释，不让整次读取倒在这里。
 */
async function readAutoAnalysisStates(
  read: NewsSentimentAutoAnalysisRead | undefined,
  rows: readonly NewsSentimentRecord[],
  asOf: string
): Promise<ReadonlyMap<string, NewsSentimentAutoAnalysisView>> {
  if (read === undefined) return new Map()
  const storyKeys = [...new Set(
    rows
      .map((row) => row.storyKey)
      .filter((key): key is string => key !== undefined && key.trim().length > 0)
  )]
  if (storyKeys.length === 0) return new Map()
  try {
    return await read({ storyKeys, asOf })
  } catch {
    return new Map()
  }
}
