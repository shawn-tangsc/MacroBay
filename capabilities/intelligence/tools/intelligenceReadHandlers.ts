import { canonicalAsOfOf } from '@platform/ai/product-tools/readAsOfTool'
import type { CapitalConditionsSnapshotResult } from '@capabilities/funds-ledger/browser'
import type { FundingRateHistoryResult } from '@capabilities/derivatives'
import type { FearGreedSnapshotResult } from '@capabilities/sentiment/browser'
import type { IntelligenceTimelinePage, IntelligenceTimelineQuery } from '@capabilities/event-watch/browser'
import {
  buildMarketPulseRows,
  dailyBriefingEnabledFromProfiles,
  declaredSourceIdsForFact,
  selectLatestPublishedEntry,
  type BriefingSourceDeclaration,
  type MarketFactId
} from '@capabilities/briefing/browser'

import type { IntelligenceTimelineRow, IntelligenceWorkspaceFilters } from '../application/intelligenceWorkspaceQueries'
import type { NewsPolarity } from '../schema/newsSentiment'

/**
 * intelligence 域的读工具 handler（从产品 `agent-capabilities/readHandlers.ts` 搬入并导出，
 * §4.1.4 / B4-4）：
 * - `get_intelligence_timeline`；
 * - `get_daily_pulse`；
 * - `get_latest_conclusion`。
 *
 * 能力包不 import 产品：时间线服务、公共查询、新闻查询、源声明与摘要仓储都由调用方经窄口注入。
 * 产品旧路径的 handler 由殿开发在本批收口时改调这些导出后删除。
 */

export type IntelligenceTimelineServicePort = Readonly<{
  getWorkspaceTimeline: (filters?: IntelligenceWorkspaceFilters) => Promise<readonly IntelligenceTimelineRow[]>
  getTimeline: (query?: IntelligenceTimelineQuery) => Promise<IntelligenceTimelinePage>
}>

export type IntelligenceTimelineReadDeps = Readonly<{
  service: IntelligenceTimelineServicePort
}>

/**
 * 工作台时间线行已经是读者可见契约：只去掉内部行键、原始匹配结构（带 watchlist/持仓输入）
 * 与聚合簇 id；item id 保留，`get_evidence_excerpt` 仍可调用。
 */
export function projectTimelineRow(row: IntelligenceTimelineRow): Omit<
  IntelligenceTimelineRow,
  'rowId' | 'clusterId' | 'match'
> {
  const { rowId: _rowId, clusterId: _clusterId, match: _match, ...visible } = row
  return visible
}

/** 事件时间线条目：保留读数，去掉原始匹配输出与决策 id。 */
export function projectTimelineItem(item: {
  event: {
    id: string
    sourceId: string
    sourceType: string
    title: string
    summary?: string
    url?: string
    publishedAt: string
    detectedAt: string
    category: string
    symbols: string[]
    assets: string[]
    sourceTrust: string
    marketWideCritical?: boolean
    impact?: unknown
  }
  alertStatus?: string
}): Record<string, unknown> {
  const { event } = item
  return {
    eventId: event.id,
    sourceId: event.sourceId,
    sourceType: event.sourceType,
    title: event.title,
    ...(event.summary ? { summary: event.summary } : {}),
    ...(event.url ? { url: event.url } : {}),
    publishedAt: event.publishedAt,
    detectedAt: event.detectedAt,
    category: event.category,
    symbols: [...event.symbols],
    assets: [...event.assets],
    sourceTrust: event.sourceTrust,
    ...(event.marketWideCritical === undefined ? {} : { marketWideCritical: event.marketWideCritical }),
    ...(event.impact === undefined ? {} : { impact: event.impact }),
    ...(item.alertStatus ? { alertStatus: item.alertStatus } : {})
  }
}

export async function handleGetIntelligenceTimelineWithDeps(
  input: unknown,
  deps: IntelligenceTimelineReadDeps
): Promise<unknown> {
  const { view = 'timeline', limit = 50, filters } = (input ?? {}) as Readonly<{
    view?: 'timeline' | 'workspace'
    limit?: number
    filters?: Record<string, unknown>
  }>
  const service = deps.service

  if (view === 'workspace') {
    const rows = await service.getWorkspaceTimeline((filters ?? {}) as never)
    return {
      state: rows.length > 0 ? 'available' : 'empty',
      items: rows.map(projectTimelineRow),
      caveats: []
    }
  }

  const scope = filters?.scope
  const page = await service.getTimeline({
    ...(typeof scope === 'string' ? { filter: scope as never } : {}),
    limit
  })
  return {
    state: page.items.length > 0 ? 'available' : 'empty',
    items: page.items.map(projectTimelineItem),
    caveats: []
  }
}

export type DailyPulseFailure = Readonly<{ code: string; source: string }>

const PULSE_SOURCE_BY_ROW: Readonly<Record<string, Readonly<{ code: string; source: string }>>> = Object.freeze({
  'fear-greed': { code: 'fear-greed-read-failed', source: 'fear-greed-index' },
  'funding-btc': { code: 'funding-rate-read-failed', source: 'funding-rate-history' },
  'funding-eth': { code: 'funding-rate-read-failed', source: 'funding-rate-history' },
  stablecoin: { code: 'stablecoin-read-failed', source: 'stablecoin-supply' },
  'etf-btc': { code: 'etf-read-failed', source: 'etf-flows' },
  'etf-eth': { code: 'etf-read-failed', source: 'etf-flows' }
})

/**
 * 一行读数「为什么没有值」→ 读者面能用的具名码 + 来源。`capital-gate` 原样保留；
 * `query-failed` 与 `etf-unavailable` 换成这一行自己的码，表外的行不退回笼统码。
 */
export function dailyPulseFailureOf(row: Readonly<{ id: string; reason?: string }>): DailyPulseFailure | undefined {
  if (row.reason === undefined) return undefined
  if (row.reason === 'capital-gate') return Object.freeze({ code: 'capital-gate', source: 'capital-conditions' })
  if (row.reason === 'not-collected') return Object.freeze({ code: 'not-collected', source: PULSE_SOURCE_BY_ROW[row.id]?.source ?? 'unknown' })
  const named = PULSE_SOURCE_BY_ROW[row.id]
  return named === undefined ? undefined : Object.freeze({ ...named })
}

export type DailyPulseReadDeps = Readonly<{
  publicQueryService: Readonly<{
    queryFearGreedSnapshot: (input: Readonly<{ asOf: string }>) => Promise<FearGreedSnapshotResult>
    queryFundingRateHistory: (input: Readonly<{ asOf: string }>) => Promise<FundingRateHistoryResult>
    queryCapitalConditionsSnapshot: (input: Readonly<{ asOf: string }>) => Promise<CapitalConditionsSnapshotResult>
  }>
  newsSentiment: Readonly<{
    query?: Readonly<{
      query: (input: Readonly<{ asOf: string; window: '24h'; limit: number }>) => Promise<Readonly<{
        state: 'available' | 'empty' | 'unavailable'
        items: readonly Readonly<{ polarity: NewsPolarity }>[]
      }>>
    }>
  }>
  sourceProfileStore?: Readonly<{
    listProfiles: () => Promise<readonly Readonly<{ sourceId: string; enabled: boolean }>[]>
  }>
  sourceDeclarations: () => readonly BriefingSourceDeclaration[]
}>

async function readOr<T>(read: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await read()
  } catch {
    return fallback
  }
}

async function readDailyPulseProfiles(deps: DailyPulseReadDeps) {
  if (deps.sourceProfileStore === undefined) return undefined
  try {
    return await deps.sourceProfileStore.listProfiles()
  } catch {
    return undefined
  }
}

async function readDailyPulseNews(
  deps: DailyPulseReadDeps,
  asOf: string
): Promise<Readonly<{
  state: 'available' | 'empty' | 'unavailable' | 'source-disabled'
  counts?: Readonly<{ bearish: number; bullish: number; mixed: number; neutral: number }>
  itemCount?: number
}>> {
  const query = deps.newsSentiment.query
  if (query === undefined) return Object.freeze({ state: 'unavailable' as const })
  try {
    const view = await query.query({ asOf, window: '24h', limit: 100 })
    const counts = { bearish: 0, bullish: 0, mixed: 0, neutral: 0 }
    for (const item of view.items) counts[item.polarity] += 1
    return Object.freeze({ state: view.state, counts: Object.freeze(counts), itemCount: view.items.length })
  } catch {
    return Object.freeze({ state: 'unavailable' as const })
  }
}

/** agent 眼中的今日读数：只读已有查询，不生成、不写库、不触发采集。 */
export async function handleGetDailyPulseWithDeps(
  input: unknown,
  deps: DailyPulseReadDeps
): Promise<unknown> {
  const asOf = canonicalAsOfOf(input)
  if (asOf === undefined) throw new Error('daily-pulse-invalid-as-of')
  const [fearGreed, funding, capital, news, profiles] = await Promise.all([
    readOr(() => deps.publicQueryService.queryFearGreedSnapshot({ asOf }), {
      state: 'unavailable' as const, failureCode: 'fear-greed-query-unavailable' as const
    }),
    readOr(() => deps.publicQueryService.queryFundingRateHistory({ asOf }), {
      state: 'unavailable' as const, failureCode: 'funding-rate-history-query-unavailable' as const
    }),
    readOr(() => deps.publicQueryService.queryCapitalConditionsSnapshot({ asOf }), {
      state: 'unavailable' as const, failureCode: 'capital-conditions-query-unavailable' as const
    }),
    readDailyPulseNews(deps, asOf),
    readDailyPulseProfiles(deps)
  ])
  const rows = buildMarketPulseRows({
    asOf,
    enabled: dailyBriefingEnabledFromProfiles(profiles, (factId: MarketFactId) =>
      declaredSourceIdsForFact(deps.sourceDeclarations(), factId)),
    fearGreed,
    funding,
    capital
  })
  const readings = rows.map((row) => {
    const failure = dailyPulseFailureOf(row)
    return Object.freeze({
      id: row.id,
      group: row.id === 'fear-greed' ? 'sentiment' as const : 'funds' as const,
      labelKey: row.labelKey,
      state: row.state,
      value: row.value,
      change: row.change,
      ...(row.changeReason ? { changeReason: row.changeReason } : {}),
      window: row.window,
      observedAt: row.observedAt,
      ...(failure === undefined ? {} : { reason: failure.code, source: failure.source })
    })
  })
  const hasValue = readings.some((row) => row.state === 'available' || row.state === 'stale')
  const hasGap = readings.some((row) => row.state === 'unavailable' || row.state === 'source-disabled')
  return Object.freeze({
    state: hasValue ? (hasGap ? 'partial' : 'available') : 'unavailable',
    asOf,
    readings: Object.freeze(readings),
    news,
    caveats: Object.freeze([
      ...(hasGap ? ['reading-gap'] : []),
      ...(news.state === 'available' || news.state === 'empty' ? [] : ['news-unavailable']),
      ...(profiles ? [] : ['source-switches-unknown'])
    ])
  })
}

export type LatestConclusionReadDeps = Readonly<{
  repository: Readonly<{
    listTimeline: (input: Readonly<{ limit: number }>) => Readonly<{
      items: readonly Readonly<{
        occurredAt: string
        summaryRef: string | null
        direction?: string | null
        status: string
        kind: string
      }>[]
    }>
    getSummary: (summaryId: string) => Readonly<{
      id: string
      createdAt: string
      eventAssessment?: string
      conclusion?: Readonly<{
        direction?: string | null
        summary?: string | null
        change?: string | null
        conditions?: readonly string[] | null
      }> | null
      counterEvidence: readonly Readonly<{ statement: string; evidenceRefId: string }>[]
      directions: readonly Readonly<{ horizon: string; direction: string; confidence: string; rationale: string }>[]
    }> | undefined
    listPredictions: (summaryId: string) => readonly Readonly<{
      asset: string
      horizonEnd: string
      invalidation: string
    }>[]
  }>
}>

/** 某时刻之前最新一条已发布判断；只读已发布摘要与预测，不触发分析也不写库。 */
export async function handleGetLatestConclusionWithDeps(
  input: unknown,
  deps: LatestConclusionReadDeps
): Promise<unknown> {
  const asOf = (input as { asOf?: unknown } | null)?.asOf
  if (typeof asOf !== 'string' || !Number.isFinite(Date.parse(asOf))) throw new Error('latest-conclusion-invalid-as-of')
  const repository = deps.repository
  const boundary = Date.parse(asOf)
  const page = repository.listTimeline({ limit: 50 })
  const latest = selectLatestPublishedEntry(page.items.filter((entry) => {
    const at = Date.parse(entry.occurredAt)
    return Number.isFinite(at) && at <= boundary
  }))
  if (!latest?.summaryRef) return Object.freeze({ state: 'empty' as const, asOf, caveats: Object.freeze(['no-published-conclusion']) })
  const summary = repository.getSummary(latest.summaryRef)
  if (!summary) return Object.freeze({ state: 'empty' as const, asOf, caveats: Object.freeze(['summary-not-found']) })
  const predictions = repository.listPredictions(latest.summaryRef)
  const conclusion = summary.conclusion
  return Object.freeze({
    state: 'available' as const,
    asOf,
    summaryId: summary.id,
    publishedAt: summary.createdAt,
    direction: conclusion?.direction ?? latest.direction ?? 'undecided',
    summary: conclusion?.summary ?? summary.eventAssessment ?? '',
    ...(conclusion?.change ? { change: conclusion.change } : {}),
    conditions: Object.freeze([...(conclusion?.conditions ?? [])]),
    invalidations: Object.freeze(predictions.map((prediction) => Object.freeze({
      asset: prediction.asset,
      horizonEnd: prediction.horizonEnd,
      text: prediction.invalidation
    }))),
    counterEvidence: Object.freeze(summary.counterEvidence.map((claim) => Object.freeze({
      statement: claim.statement,
      evidenceRefId: claim.evidenceRefId
    }))),
    directions: Object.freeze(summary.directions.map((entry) => Object.freeze({
      horizon: entry.horizon,
      direction: entry.direction,
      confidence: entry.confidence,
      rationale: entry.rationale
    }))),
    caveats: Object.freeze(conclusion ? [] : ['legacy-conclusion'])
  })
}
