import type { OptionSkewStoreRead } from '@capabilities/sentiment'
import { randomUUID } from 'node:crypto'

import type { IntelligencePipeline } from '../../../application/intelligencePipeline'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import '../../../application/sourceRegistryConfiguration.ts'
import type { IntelligenceImpact } from '@capabilities/intelligence'
import type { IntelligenceItem } from '@capabilities/intelligence'
import type { IntelligenceSentimentHorizon } from '@capabilities/intelligence'
import type {IntelligenceSourceDefinition } from '@capabilities/data-sources'
import type { IntelligenceSentimentAggregate } from '@capabilities/intelligence'
import {
  compareIsoTime,
  isVisibleAsOf,
  isWithinEventTimeWindow,
  normalizeMaxItems,
  normalizeTimeWindow,
  VISIBLE_AT
} from '@capabilities/intelligence'
import { crossAssetNotWired, crossAssetRejected, crossAssetThrew, readCrossAssetFailure, recordCrossAssetFailure } from '@capabilities/market-watch'
import { parseCrossAssetSnapshot, type CrossAssetRange, type CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { buildEvidenceRef, buildEvidenceExcerpt } from '@capabilities/intelligence'
import {
  aggregateMatchesQueryFilters,
  impactMatchesQueryFilters,
  itemMatchesImpactFilters
} from '@capabilities/intelligence'
import {
  MARKET_INTELLIGENCE_QUERY_CAVEATS,
  MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
  MARKET_INTELLIGENCE_QUERY_TYPES,
  type AgentSafeEvidenceRef,
  type FundingRateHistoryQueryInput,
  type FundingRateHistoryResult,
  type CapitalConditionsSnapshotQueryInput,
  type CapitalConditionsSnapshotResult,
  type EvidenceExcerptQueryInput,
  type FearGreedSnapshotQueryInput,
  type FearGreedSnapshotResult,
  type SentimentOptionsCardQueryInput,
  type SentimentOptionsCardResult,
  type EvidenceExcerptResult,
  type ImpactTimelineData,
  type MarketIntelligenceQueryCaveat,
  type MarketIntelligenceQueryFilters,
  type MarketIntelligenceQueryResult,
  type MarketIntelligenceQueryScope,
  type MarketIntelligenceQueryType,
  type MarketIntelligenceTimeBoundQueryInput,
  type PublicImpactView,
  type RelatedEventsData,
  type SentimentSeriesData,
  type SentimentSnapshotData,
  type SourceHealthData
} from '@capabilities/intelligence/browser'
import {
  buildSentimentSnapshotData,
  buildSentimentSeriesData,
  buildRelatedEventsData,
  buildImpactTimelineData,
  parseIdList,
  parseJsonRecord
} from '@capabilities/intelligence'
import { queryFearGreedSnapshot, querySentimentOptionsCard } from '@capabilities/sentiment'
import type { DvolIndex, DvolReadResult } from '@capabilities/sentiment/browser'
import { queryFundingRateHistoryAsync, queryOpenInterestHistoryAsync } from '@capabilities/derivatives'
import type { LongShortRatioResult } from '@capabilities/derivatives'
import type { LiquidationMapReferenceResult } from '@capabilities/derivatives'
import type { FootprintDensityResult } from '@capabilities/derivatives'
import { openInterestUnavailable, type OpenInterestHistoryResult } from '@capabilities/derivatives/browser'
import { divergenceUnavailable, type MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { queryMarketDivergenceAsync, readSentimentLeg, type DivergenceLegReader } from '@capabilities/market-watch'
import { attachModuleSignals, type SignalAnalysisReader } from '@capabilities/macro-research'
import { DEFAULT_SOURCE_FRESHNESS_MS, isSourceStaleAsOf } from '@capabilities/macro-research'
import { isDefillamaStablecoinRetiredPath } from '@capabilities/data-sources'
import type { ModuleSignalAnalysisRead } from '@platform/ai/analysis-run/store/signalAnalysisRead'
import type { SignalWithWindow } from '@capabilities/intelligence'
import type { ModuleSignal, ModuleSignalModuleId } from '@capabilities/briefing/browser'
import type { ModuleSignalProducer as SharedModuleSignalProducer } from '@capabilities/shared-contracts'
import { createPriceLegReader } from '@capabilities/market-watch/browser'
type ModuleSignalProducer = SharedModuleSignalProducer<ModuleSignalModuleId>
import type { NewsSentimentView } from '@capabilities/intelligence'
import type { NewsSentimentQuery } from '@capabilities/intelligence'
import type { FundingRateHistoryStore, PerpetualPositioningStore } from '@capabilities/derivatives'
import { impactMatchesScope, itemMatchesScope, normalizeQueryScope, type ResolvedQueryScope } from '@capabilities/intelligence'
import { buildQueryResultHash } from '@capabilities/intelligence'
import { buildSourceCoverageAsOf, summarizeSourceCoverage } from '@capabilities/shared-contracts'
import type { createCapitalConditionsSnapshotQueryService } from '@capabilities/funds-ledger'
import type { MacroEconomicCalendarMonthResult } from '@capabilities/event-watch'
import type {
  MacroHistoryDailyClosesRequest,
  MacroHistoryDailyClosesResult,
  MacroHistoryAsOfQuery,
  MacroHistoryAsOfRequest,
  MacroHistoryAsOfResult
} from '@capabilities/briefing'
import type { MacroMarketSnapshot } from '@capabilities/market-watch'
import type { MacroRatesSnapshot } from '@capabilities/macro-research'
import type { MarketCalendarPage } from '@capabilities/event-watch/browser'
import type { MarketCalendarFreshness } from '@capabilities/event-watch/browser'
import { createMarketCalendarReadSurface, type MarketCalendarBinding } from '@capabilities/event-watch'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'
import type { PolicyPathContextRead } from '@capabilities/macro-research'

const sourceCoveragePolicy = Object.freeze({
  isSourceStale: (input: {
    sourceId: string
    adapterConfig?: Record<string, unknown>
    lastSuccessAt: string
    asOf: string
  }) => isSourceStaleAsOf({
    ...input,
    defaultFreshnessMs: DEFAULT_SOURCE_FRESHNESS_MS
  }),
  isRetiredSource: isDefillamaStablecoinRetiredPath
})

export type MarketIntelligencePublicQueryService = {
  querySentimentSnapshot: (
    input: MarketIntelligenceTimeBoundQueryInput
  ) => Promise<MarketIntelligenceQueryResult<SentimentSnapshotData>>
  querySentimentSeries: (
    input: MarketIntelligenceTimeBoundQueryInput
  ) => Promise<MarketIntelligenceQueryResult<SentimentSeriesData>>
  queryRelatedEvents: (
    input: MarketIntelligenceTimeBoundQueryInput
  ) => Promise<MarketIntelligenceQueryResult<RelatedEventsData>>
  queryImpactTimeline: (
    input: MarketIntelligenceTimeBoundQueryInput
  ) => Promise<MarketIntelligenceQueryResult<ImpactTimelineData>>
  getSourceHealth: (
    input: MarketIntelligenceTimeBoundQueryInput
  ) => Promise<MarketIntelligenceQueryResult<SourceHealthData>>
  getEvidenceExcerpt: (
    input: EvidenceExcerptQueryInput
  ) => Promise<MarketIntelligenceQueryResult<EvidenceExcerptResult>>
  queryFearGreedSnapshot: (input: FearGreedSnapshotQueryInput) => Promise<FearGreedSnapshotResult>
  /** The card's one read: both halves, each with its own state; the skew half reads "not connected" until its store exists. */
  querySentimentOptionsCard: (input: SentimentOptionsCardQueryInput) => Promise<SentimentOptionsCardResult>
  queryFundingRateHistory: (input: FundingRateHistoryQueryInput) => Promise<FundingRateHistoryResult>
  queryOpenInterestHistory: (input: { asOf: string; window: unknown; includeDailyCloses?: boolean }) => Promise<OpenInterestHistoryResult>
  /** 合约拥挤度三项：只进图，不进六问快照（2026-12-07）。 */
  queryLongShortRatio: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<LongShortRatioResult>
  /**
   * 这一台机器有没有配 0xRouter（合约拥挤度三项共用一个凭据）。
   * 与「读失败」分开：没配时投影只记一个「没配」缺口、一次请求都不发；读失败才是 `unavailable`。
   */
  hasFuturesCrowding?: () => boolean
  /** 驾驶舱读数：一个页面一次读（库优先，缺则现取）。 */
  queryCockpitReadings?: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>
  /** 抽屉三块：爆仓历史柱 / 实时爆仓列表 / 巨鲸（全走库，零网络）。 */
  queryCockpitExtras?: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>
  /**
   * **只读库**的合约拥挤度快照（分析侧用）：不现取、不占额度；没过期就返回数据，
   * 过期或空由调用方记 caveat。返回 undefined 表示这台机器没有这条读口。
   */
  queryFuturesCrowdingSnapshot?: (input: { asOf: string }) => Promise<import('@capabilities/derivatives').FuturesCrowdingSnapshotData>
  queryLiquidationMapReference: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<LiquidationMapReferenceResult>
  queryFootprintDensity: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<FootprintDensityResult>
  queryMarketDivergence: (input: { asOf: string }) => Promise<MarketDivergenceResult>
  /**
   * The module rules' signals at one instant, for the chips the dashboard reads.
   *
   * A list, not a tree: a leg that can answer adds itself here when its wiring lands, so the page
   * reads one shape whether one rule or four can speak today.
   */
  queryModuleSignals: (input: { asOf: string }) => Promise<readonly SignalWithWindow[]>
  /** Late-bound for the same reason the other readers are: the leg's store is built in bootstrap. */
  addModuleSignalProducer: (producer: ModuleSignalProducer) => void
  /**
   * The analysis state of the signals above, mounted at assembly time for the same reason: the
   * store is built in the bootstrap. A whole screenful costs two queries — the ledger once, the
   * runs once — because a lookup per chip would put a query behind every card.
   */
  addSignalAnalysisReader: (reader: SignalAnalysisReader) => void
  /** Signals and their states together, so the page reads one body. */
  queryModuleSignalRead: (input: { asOf: string }) => Promise<ModuleSignalAnalysisRead>
  queryCapitalConditionsSnapshot: (input: CapitalConditionsSnapshotQueryInput) => Promise<CapitalConditionsSnapshotResult>
  queryMacroEconomicCalendarMonth: (input: { month: string; asOf: string; maxEvents?: number }) => Promise<MacroEconomicCalendarMonthResult>
  setMacroEconomicCalendarQuery: (query: Pick<MacroEconomicCalendarQuery, 'queryMonth'> | undefined) => void
  queryMarketCalendarMonth: (input: unknown) => MarketCalendarPage
  setMarketCalendarQuery: (query: MarketCalendarBinding | undefined) => void
  /** 交易日口径的事实（R47 §6，同步）：未绑 / 那年没拉到 = `undefined`，由调用方走规则兜底。 */
  readUsEquityTradingDayClosures: (years: readonly number[]) => UsEquityTradingDayClosures | undefined
  /** 日历实际有多旧、最后一次尝试为什么结束（`A0.8`）；语义与两种失败见 `marketCalendarReadSurface`。 */
  queryMarketCalendarFreshness: () => Promise<MarketCalendarFreshness>
  /**
   * The cross-asset snapshot the analysis reads for price and relative returns.
   *
   * Late-bound like the calendar queries because the query instance is created in bootstrap,
   * where the cross-asset store and runtime live. The payload is validated with the same
   * parser the renderer uses, so the analysis can never read a shape the panel would reject.
   */
  /** `knowledgeAt` is required: a caller that forgets it silently asks the frozen as-of view. */
  queryCrossAssetSnapshot: (input: { range: CrossAssetRange; asOf: string; knowledgeAt: string }) => Promise<CrossAssetSnapshot | undefined>
  /** Why the last cross-asset read answered nothing; see `crossAssetFailureReason`. */
  getCrossAssetQueryFailure?: () => string | null
  setCrossAssetQuery: (query: Pick<CrossAssetQuery, 'query'> | undefined) => void
  /** The scored-headline reader the news page and the analysis already share. */
  setNewsSentimentQuery: (query: { query: (input: NewsSentimentQuery) => Promise<NewsSentimentView> } | undefined) => void
  /**
   * The macro snapshot the 市场状态 block reads: the dollar row (licensed `dxy-real`, or the labelled
   * `dxy-synthetic` fallback) and gold's stored level with its window returns.
   *
   * Late-bound like the cross-asset query because the store and the live gold tick are created in
   * bootstrap. It is a *synchronous* read of an in-memory store, so the analysis can call it inside a
   * projection without making the projection async; an unwired query answers `undefined`, which the
   * projection reports as `query-unavailable` rather than as an empty market.
   */
  queryMacroMarketSnapshot: () => MacroMarketSnapshot | undefined
  setMacroMarketSnapshotQuery: (query: Pick<MacroMarketSnapshotQuery, 'snapshot'> | undefined) => void
  /**
   * FRED's daily rate readings for the same block. Synchronous for the same reason, and unwired means
   * unavailable rather than flat.
   */
  queryMacroRatesSnapshot: () => MacroRatesSnapshot | undefined
  setMacroRatesSnapshotQuery: (query: Pick<MacroRatesSnapshotQuery, 'snapshot'> | undefined) => void
  /**
   * The dollar, gold and the two 10-year yields as they stood at an instant: the one historical read
   * of those series, and the reader the daily brief's backfill tool is built on.
   *
   * Late-bound and synchronous for the same reasons as the two snapshots above. `undefined` means no
   * historical reader is wired in this build — a caller has to report that as unavailable, never as
   * an empty store and never by substituting the current snapshot.
   */
  queryMacroHistoryAsOf: (input: MacroHistoryAsOfRequest) => MacroHistoryAsOfResult | undefined
  setMacroHistoryAsOfQuery: (query: Pick<MacroHistoryAsOfQuery, 'read' | 'readDailyCloses'> | undefined) => void
  /**
   * The UTC daily close sequence of the dollar or gold, and how many closed days it holds.
   *
   * The percentile is computed above this port, once: the brief and the dashboard read this same
   * sequence, so a row cannot be printed at two different percentiles. `undefined` means the reader is
   * not wired in this build — a gap, never an empty series.
   */
  queryMacroHistoryDailyCloses: (input: MacroHistoryDailyClosesRequest) => MacroHistoryDailyClosesResult | undefined
  /**
   * The policy path the analysis reads: the next FOMC meeting, the market's odds for it, the target
   * range, the latest SEP and the last vote. Late-bound like the rate blocks because the policy
   * query is created in bootstrap; the implementation also checks the source switch, so a disabled
   * source answers `disabled` rather than handing the analysis stale odds.
   */
  queryPolicyPath: (input: { asOf: string }) => Promise<PolicyPathContextRead>
  setPolicyPathQuery: (query: { read: (input: { asOf: string }) => Promise<PolicyPathContextRead> } | undefined) => void
  /**
   * The stored option-skew days. Late-bound like the other readers: the point store is built in
   * bootstrap after this service exists. Absent means "not wired yet", which the card reports as a
   * collect failure rather than as an empty series.
   */
  setOptionSkewReader: (reader: (() => OptionSkewStoreRead) | undefined) => void
  /** VIX 的最近 N 行日读数（新的在前）。缺席＝还没接上，卡片读成 unavailable。 */
  setVixRecentReader: (reader: (() => readonly Readonly<{ atMs: number; value: number }>[]) | undefined) => void
  /** DVOL 的只读读数（BTC / ETH 各一条，形态同 VIX）。缺席＝还没接上，卡片写「未接」。 */
  setDvolReader: (reader: ((index: DvolIndex) => DvolReadResult) | undefined) => void
  /**
   * 卡底那句的 BTC 日收盘读取器（只读，不进分析快照）。**由市场状态那条线交付
   * `closesAtUtcDay` 后注入**，本线不再自己取数（第二条口径即缺陷）。
   * 第二个参数是**这一次查询**的 `asOfMs`：装配处不许固化它。
   */
  setBtcDayCloseReader: (reader: ((day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined) | undefined) => void
}

type MacroEconomicCalendarQuery = {
  queryMonth: (input: unknown) => MacroEconomicCalendarMonthResult
}

type CrossAssetQuery = {
  query: (input: { range: CrossAssetRange; asOf?: string; knowledgeAt?: string }) => unknown
}

type MacroMarketSnapshotQuery = {
  snapshot: () => MacroMarketSnapshot
}

type MacroRatesSnapshotQuery = {
  snapshot: () => MacroRatesSnapshot
}

export type CreateMarketIntelligencePublicQueryServiceInput = {
  pipeline: IntelligencePipeline
  listSourceDefinitions?: () => IntelligenceSourceDefinition[]
  capitalConditionsQuery?: ReturnType<typeof createCapitalConditionsSnapshotQueryService>
  fundingRateHistoryStore?: Pick<FundingRateHistoryStore, 'read'>
  perpetualPositioningStore?: Pick<PerpetualPositioningStore, 'read'>
  macroEconomicCalendarQuery?: Pick<MacroEconomicCalendarQuery, 'queryMonth'>
  marketCalendarQuery?: MarketCalendarBinding
  /**
   * 合约拥挤度三项的读取器（2026-12-07）：由装配层用 0xRouter 凭据 + 平台 fetch 建好后注入。
   * 缺席（没配 0xRouter）时三个查询各自回 `unavailable`——「读不到」与「确实没有」不合并。
   */
  futuresCrowdingSnapshot?: (input: { asOf: string }) => Promise<import('@capabilities/derivatives').FuturesCrowdingSnapshotData>
  cockpitReadings?: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>
  /** 抽屉三块的数据：全部读库，零网络。 */
  cockpitExtras?: (input: { asOf: string; asset: 'btc' | 'eth' }) => Promise<unknown>
  futuresCrowding?: Readonly<{
    ratios: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LongShortRatioResult>
    liquidationMap: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<LiquidationMapReferenceResult>
    footprint: (input: Readonly<{ asOf: string; asset: 'btc' | 'eth' }>) => Promise<FootprintDensityResult>
  }>
}

export function createMarketIntelligencePublicQueryService(
  input: CreateMarketIntelligencePublicQueryServiceInput
): MarketIntelligencePublicQueryService {
  const listSourceDefinitions = input.listSourceDefinitions ?? listIntelligenceSourceDefinitions
  let macroEconomicCalendarQuery = input.macroEconomicCalendarQuery
  const marketCalendar = createMarketCalendarReadSurface(input.marketCalendarQuery)
  let crossAssetQuery: CrossAssetQuery | undefined
  let newsSentimentQuery: { query: (input: NewsSentimentQuery) => Promise<NewsSentimentView> } | undefined
  let macroMarketSnapshotQuery: MacroMarketSnapshotQuery | undefined
  let macroRatesSnapshotQuery: MacroRatesSnapshotQuery | undefined
  let macroHistoryAsOfQuery: Pick<MacroHistoryAsOfQuery, 'read' | 'readDailyCloses'> | undefined
  let policyPathContextQuery: { read: (input: { asOf: string }) => Promise<PolicyPathContextRead> } | undefined
  let optionSkewReader: (() => OptionSkewStoreRead) | undefined
  let vixRecentReader: (() => readonly Readonly<{ atMs: number; value: number }>[]) | undefined
  let dvolReader: ((index: DvolIndex) => DvolReadResult) | undefined
  let btcDayCloseReader: ((day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined) | undefined

  const service = {
    querySentimentSnapshot: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSnapshot,
        queryInput,
        pipeline: input.pipeline,
        listSourceDefinitions,
        buildData: ({ aggregates, items, scope, filters, asOf, caveats }) =>
          buildSentimentSnapshotData({ aggregates, items, scope, filters, asOf, caveats })
      }),
    querySentimentSeries: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sentimentSeries,
        queryInput,
        pipeline: input.pipeline,
        listSourceDefinitions,
        buildData: ({ aggregates, items, scope, filters, timeWindow, maxItems, asOf, caveats }) =>
          buildSentimentSeriesData({ aggregates, items, scope, filters, timeWindow, maxItems, asOf, caveats })
      }),
    queryRelatedEvents: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.relatedEvents,
        queryInput,
        pipeline: input.pipeline,
        listSourceDefinitions,
        buildData: ({ items, impacts, scope, filters, timeWindow, maxItems, asOf }) =>
          buildRelatedEventsData({
            items,
            impacts,
            scope,
            filters,
            timeWindow,
            maxItems,
            asOf,
            pipeline: input.pipeline
          })
      }),
    queryImpactTimeline: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.impactTimeline,
        queryInput,
        pipeline: input.pipeline,
        listSourceDefinitions,
        buildData: ({ items, impacts, scope, filters, timeWindow, maxItems, asOf }) =>
          buildImpactTimelineData({
            items,
            impacts,
            scope,
            filters,
            timeWindow,
            maxItems,
            asOf,
            pipeline: input.pipeline
          })
      }),
    getSourceHealth: (queryInput) =>
      executeQuery({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.sourceHealth,
        queryInput,
        pipeline: input.pipeline,
        listSourceDefinitions,
        buildData: ({ sourceCoverage }) => ({
          sources: sourceCoverage,
          summary: summarizeSourceCoverage(sourceCoverage)
        })
      }),
    getEvidenceExcerpt: async (queryInput) => {
      const asOf = queryInput.asOf.trim()
      const items = input.pipeline.listItems()
      const { item, rawRecord } = resolveEvidenceTarget(input.pipeline, queryInput, items, asOf)
      const excerpt = buildEvidenceExcerpt({
        item,
        rawRecord,
        asOf,
        maxExcerptChars: queryInput.maxExcerptChars
      })
      const caveats: MarketIntelligenceQueryCaveat[] = []
      if (!excerpt) {
        caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.evidenceNotVisibleAsOf)
      }
      const sourceCoverage = buildSourceCoverageAsOf({
        definitions: listSourceDefinitions(),
        runtimeStates: input.pipeline.listRuntimeStatesAsOf(asOf),
        items,
        asOf,
        includedSourceIds: item ? new Set([item.sourceId]) : undefined
      }, sourceCoveragePolicy)
      return buildEnvelope({
        queryType: MARKET_INTELLIGENCE_QUERY_TYPES.evidenceExcerpt,
        asOf,
        scope: {},
        timeWindow: { to: asOf },
        confidence: excerpt ? 0.8 : 0,
        caveats,
        sourceCoverage,
        evidenceRefs: excerpt ? [excerpt.evidenceRef] : [],
        data: excerpt ?? {
          evidenceRef: {
            evidenceRefId: queryInput.itemId ?? queryInput.evidenceRefId ?? 'unknown',
            sourceId: item?.sourceId ?? 'unknown',
            schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
            detectedAt: asOf,
            visibleAt: asOf,
            rendererSafeSummary: '',
            caveats: [MARKET_INTELLIGENCE_QUERY_CAVEATS.evidenceNotVisibleAsOf]
          },
          title: item?.title ?? ''
        }
      })
    },
    queryFearGreedSnapshot: async (queryInput) => queryFearGreedSnapshot({ ...queryInput, pipeline: input.pipeline }),
    querySentimentOptionsCard: async (queryInput) => querySentimentOptionsCard({
      ...queryInput,
      pipeline: input.pipeline,
      readSkewReadiness: () => getIntelligenceSourceDefinition('deribit-options')?.readiness,
      ...(optionSkewReader === undefined ? {} : { readOptionSkew: optionSkewReader }),
      ...(vixRecentReader === undefined ? {} : { readVixRecent: vixRecentReader }),
      ...(dvolReader === undefined ? {} : { readDvol: dvolReader }),
      ...(btcDayCloseReader === undefined ? {} : { readBtcDayClose: btcDayCloseReader })
    }),
    queryFundingRateHistory: async (queryInput) => input.fundingRateHistoryStore
      ? queryFundingRateHistoryAsync({ ...queryInput, store: input.fundingRateHistoryStore })
      : { state: 'unavailable', failureCode: 'funding-rate-history-query-unavailable' },
    queryOpenInterestHistory: async (queryInput) => input.perpetualPositioningStore
      ? queryOpenInterestHistoryAsync({ ...queryInput, store: input.perpetualPositioningStore })
      : openInterestUnavailable(),
    /* 合约拥挤度三项：只进图、不进六问快照；没配 0xRouter 时各自回 unavailable。 */
    hasFuturesCrowding: () => input.futuresCrowding !== undefined,
    ...(input.futuresCrowdingSnapshot === undefined
      ? {}
      : { queryFuturesCrowdingSnapshot: (queryInput: { asOf: string }) => input.futuresCrowdingSnapshot!(queryInput) }),
    ...(input.cockpitReadings === undefined
      ? {}
      : { queryCockpitReadings: (queryInput: { asOf: string; asset: 'btc' | 'eth' }) => input.cockpitReadings!(queryInput) }),
    ...(input.cockpitExtras === undefined
      ? {}
      : { queryCockpitExtras: (queryInput: { asOf: string; asset: 'btc' | 'eth' }) => input.cockpitExtras!(queryInput) }),
    queryLongShortRatio: async (queryInput) => input.futuresCrowding === undefined
      ? { state: 'unavailable' as const, failureCode: 'long-short-ratio-query-unavailable' as const }
      : input.futuresCrowding.ratios(queryInput),
    queryLiquidationMapReference: async (queryInput) => input.futuresCrowding === undefined
      ? { state: 'unavailable' as const, failureCode: 'liquidation-map-reference-query-unavailable' as const }
      : input.futuresCrowding.liquidationMap(queryInput),
    queryFootprintDensity: async (queryInput) => input.futuresCrowding === undefined
      ? { state: 'unavailable' as const, failureCode: 'footprint-density-query-unavailable' as const }
      : input.futuresCrowding.footprint(queryInput),
    queryCapitalConditionsSnapshot: async (queryInput) => input.capitalConditionsQuery?.query(queryInput) ?? ({
      state: 'unavailable', failureCode: 'capital-conditions-query-unavailable'
    }),
    queryMacroEconomicCalendarMonth: async (queryInput) => macroEconomicCalendarQuery?.queryMonth(queryInput) ?? ({
      state: 'unavailable', failureCode: 'calendar-query-unavailable'
    }),
    setMacroEconomicCalendarQuery(query) {
      macroEconomicCalendarQuery = query
    },
    queryMarketCalendarMonth: (queryInput) => marketCalendar.queryMonth(queryInput),
    setMarketCalendarQuery: (query) => marketCalendar.bind(query),
    readUsEquityTradingDayClosures: (years) => marketCalendar.tradingDayClosures(years),
    queryMarketCalendarFreshness: () => marketCalendar.freshness(),
    async queryCrossAssetSnapshot(queryInput) {
      // Fail closed, but never silently: the snapshot stays `undefined` (every consumer keeps its
      // behaviour) and the reason is recorded, because "not wired", "threw" and "failed validation"
      // have three different fixes and used to be one sentence at every surface.
      if (!crossAssetQuery) {
        recordCrossAssetFailure(crossAssetNotWired())
        return undefined
      }
      let raw: unknown
      try {
        // Forwarded whole: dropping `knowledgeAt` reverted every caller to the frozen as-of view.
        raw = crossAssetQuery.query({ range: queryInput.range, asOf: queryInput.asOf, knowledgeAt: queryInput.knowledgeAt })
      } catch (error) {
        recordCrossAssetFailure(crossAssetThrew(error))
        return undefined
      }
      const rejection: { field?: string } = {}
      const parsed = parseCrossAssetSnapshot(raw, rejection)
      recordCrossAssetFailure(parsed ? null : crossAssetRejected(rejection.field))
      return parsed
    },
    getCrossAssetQueryFailure: () => readCrossAssetFailure(),
    setCrossAssetQuery(query) {
      crossAssetQuery = query
    },
    setNewsSentimentQuery(query) {
      newsSentimentQuery = query
    },
    // Fail closed to `undefined` exactly like the cross-asset read: an unwired or throwing snapshot
    // must leave the domain unavailable, never empty — "no data" and "no answer" are different facts.
    queryMacroMarketSnapshot() {
      try {
        return macroMarketSnapshotQuery?.snapshot()
      } catch {
        return undefined
      }
    },
    setMacroMarketSnapshotQuery(query) {
      macroMarketSnapshotQuery = query
    },
    queryMacroRatesSnapshot() {
      try {
        return macroRatesSnapshotQuery?.snapshot()
      } catch {
        return undefined
      }
    },
    setMacroRatesSnapshotQuery(query) {
      macroRatesSnapshotQuery = query
    },
    // Fail closed to `undefined` like the two snapshots: an unwired reader is "no historical answer
    // exists in this build", which the caller reports as a gap rather than as a stored zero.
    queryMacroHistoryAsOf(input) {
      try {
        return macroHistoryAsOfQuery?.read(input)
      } catch {
        return undefined
      }
    },
    queryMacroHistoryDailyCloses(input) {
      try {
        return macroHistoryAsOfQuery?.readDailyCloses(input)
      } catch {
        return undefined
      }
    },
    setMacroHistoryAsOfQuery(query) {
      macroHistoryAsOfQuery = query
    },
    async queryPolicyPath(input) {
      if (!policyPathContextQuery) return { state: 'unavailable' as const }
      try {
        return await policyPathContextQuery.read(input)
      } catch {
        return { state: 'unavailable' as const }
      }
    },
    setPolicyPathQuery(query) {
      policyPathContextQuery = query
    },
    setOptionSkewReader(reader) {
      optionSkewReader = reader
    },
    /** VIX 日频读数（宏观市场存储的最近 N 行）。晚绑定：存储在本服务之后才建好。 */
    setVixRecentReader(reader) {
      vixRecentReader = reader
    },
    /** DVOL 只读读数（Deribit）：偏斜那组采集装配好后晚绑定；界面「未接」与「没有读数」是两句话。 */
    setDvolReader(reader) {
      dvolReader = reader
    },
    /** 卡底那句用的 BTC 日收盘：等市场状态的共享读取函数注入；不进分析快照。 */
    setBtcDayCloseReader(reader) {
      btcDayCloseReader = reader
    }
  } as MarketIntelligencePublicQueryService

  attachModuleSignals(service)

  // Reads the service's own legs rather than reaching into stores again: one implementation of
  // "what the dashboard already knows", and the divergence rule never sees a second view of it.
  service.queryMarketDivergence = async (queryInput) => queryMarketDivergenceAsync({
    asOf: queryInput.asOf,
    read: divergenceReader(service, queryInput.asOf, newsSentimentQuery)
  })
  return service
}

function divergenceReader(service: MarketIntelligencePublicQueryService, asOf: string, newsSentimentQuery: { query: (input: NewsSentimentQuery) => Promise<NewsSentimentView> } | undefined): DivergenceLegReader {
  // The divergence legs read the window's own view: the price leg's instant is its knowledge cutoff.
  const readPriceLeg = createPriceLegReader((input) => service.queryCrossAssetSnapshot({ ...input, knowledgeAt: input.asOf }))
  return {
    stablecoin: async () => {
      const snapshot = await service.queryCapitalConditionsSnapshot({ asOf })
      return snapshot.state === 'available' && snapshot.coreStablecoins.change7dPercent !== undefined
        ? { change7dPercent: snapshot.coreStablecoins.change7dPercent, observedAt: snapshot.coreStablecoins.observedAt }
        : undefined
    },
    etf: async () => {
      const snapshot = await service.queryCapitalConditionsSnapshot({ asOf })
      if (snapshot.state !== 'available' || snapshot.etf === undefined || !('btc' in snapshot.etf)) return undefined
      return { rows: snapshot.etf.btc.rows }
    },
    openInterest: async () => {
      const result = await service.queryOpenInterestHistory({ asOf, window: '24h' })
      const latest = result.state === 'available' ? result.btc.at(-1) : undefined
      const change = result.state === 'available' ? result.change?.btc.h24Pct : undefined
      return latest && change !== undefined ? { change24hPct: change, observedAt: latest.observedAt } : undefined
    },
    funding: async () => {
      const result = await service.queryFundingRateHistory({ asOf })
      const latest = result.state === 'available' ? result.btc.at(-1) : undefined
      return latest ? { ratePercent: latest.ratePercent, observedAt: latest.observedAt } : undefined
    },
    // Anchored on the newest close the store can answer, not on the instant the card was opened:
    // the bar closing exactly at `floor(asOf)` is not written yet for the first seconds after every
    // five-minute boundary, and that made the card say "no price" while the price card showed one.
    price: () => readPriceLeg(asOf),
    sentiment: async () => {
      // An unwired reader is a fault, not a quiet day: the card must say it could not read.
      if (!newsSentimentQuery) return { state: 'unavailable' }
      const view = await newsSentimentQuery.query({ asOf, window: '24h', scope: 'market', direction: 'all', limit: 100 })
      return readSentimentLeg(view)
    }
  }
}

type QueryContext = {
  items: IntelligenceItem[]
  impacts: IntelligenceImpact[]
  aggregates: IntelligenceSentimentAggregate[]
  scope: ResolvedQueryScope
  filters?: MarketIntelligenceQueryFilters
  timeWindow: ReturnType<typeof normalizeTimeWindow>
  maxItems: number
  asOf: string
  caveats: MarketIntelligenceQueryCaveat[]
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>
}

async function executeQuery<TData>(input: {
  queryType: MarketIntelligenceQueryType
  queryInput: MarketIntelligenceTimeBoundQueryInput
  pipeline: IntelligencePipeline
  listSourceDefinitions: () => IntelligenceSourceDefinition[]
  buildData: (context: QueryContext) => TData
}): Promise<MarketIntelligenceQueryResult<TData>> {
  const timeWindow = normalizeTimeWindow(input.queryInput)
  const maxItemsResult = normalizeMaxItems(input.queryInput.maxItems)
  const scope = normalizeQueryScope(input.queryInput.scope)
  const caveats: MarketIntelligenceQueryCaveat[] = [...timeWindow.caveats, ...scope.caveats]
  if (maxItemsResult.truncated) {
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.maxItemsTruncated)
  }

  const asOf = timeWindow.asOf
  const items = input.pipeline
    .listItems()
    .filter((item) => isVisibleAsOf(VISIBLE_AT.item(item), asOf))
  const impacts = input.pipeline
    .listImpacts()
    .filter((impact) => isVisibleAsOf(VISIBLE_AT.impact(impact), asOf))
  const aggregates = input.pipeline
    .listSentimentAggregates()
    .filter((aggregate) => isVisibleAsOf(VISIBLE_AT.sentimentAggregate(aggregate), asOf))

  const includedSourceIds = new Set(items.map((item) => item.sourceId))
  const sourceCoverage = buildSourceCoverageAsOf({
    definitions: input.listSourceDefinitions(),
    runtimeStates: input.pipeline.listRuntimeStatesAsOf(asOf),
    items,
    asOf,
    includedSourceIds
  }, sourceCoveragePolicy)

  if (sourceCoverage.every((entry) => entry.productionState !== 'fresh' && !entry.includedInResult)) {
    caveats.push(MARKET_INTELLIGENCE_QUERY_CAVEATS.insufficientSourceCoverage)
  }

  const data = input.buildData({
    items,
    impacts,
    aggregates,
    scope,
    filters: input.queryInput.filters,
    timeWindow,
    maxItems: maxItemsResult.value,
    asOf,
    caveats,
    sourceCoverage
  })

  const evidenceRefs = collectEvidenceRefs(data)
  const confidence = computeConfidence(sourceCoverage, caveats)

  return buildEnvelope({
    queryType: input.queryType,
    asOf,
    scope: input.queryInput.scope ?? {},
    timeWindow: {
      from: timeWindow.from,
      to: timeWindow.to,
      lookbackWindowMs: timeWindow.lookbackWindowMs
    },
    confidence,
    caveats: [...new Set(caveats)] as MarketIntelligenceQueryCaveat[],
    sourceCoverage,
    evidenceRefs,
    data
  })
}

function buildEnvelope<TData>(input: {
  queryType: MarketIntelligenceQueryType
  asOf: string
  scope: MarketIntelligenceQueryScope
  timeWindow: MarketIntelligenceQueryResult<TData>['timeWindow']
  confidence: number
  caveats: MarketIntelligenceQueryCaveat[]
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>
  evidenceRefs: AgentSafeEvidenceRef[]
  data: TData
}): MarketIntelligenceQueryResult<TData> {
  const queryId = randomUUID()
  const servedAt = new Date().toISOString()
  const hashInput = {
    schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
    queryType: input.queryType,
    asOf: input.asOf,
    scope: input.scope,
    timeWindow: input.timeWindow,
    confidence: input.confidence,
    caveats: input.caveats,
    sourceCoverage: input.sourceCoverage,
    evidenceRefs: input.evidenceRefs,
    data: input.data
  }

  return {
    schemaVersion: MARKET_INTELLIGENCE_QUERY_SCHEMA_VERSION,
    queryId,
    queryType: input.queryType,
    asOf: input.asOf,
    servedAt,
    resultHash: buildQueryResultHash(hashInput),
    scope: input.scope,
    timeWindow: input.timeWindow,
    confidence: input.confidence,
    caveats: input.caveats,
    sourceCoverage: input.sourceCoverage,
    evidenceRefs: input.evidenceRefs,
    data: input.data
  }
}



function collectEvidenceRefs(data: unknown): AgentSafeEvidenceRef[] {
  const refs: AgentSafeEvidenceRef[] = []
  if (!data || typeof data !== 'object') return refs

  const record = data as Record<string, unknown>
  if (Array.isArray(record.events)) {
    for (const event of record.events) {
      if (event && typeof event === 'object' && Array.isArray((event as { evidenceRefs?: unknown }).evidenceRefs)) {
        refs.push(...((event as { evidenceRefs: AgentSafeEvidenceRef[] }).evidenceRefs ?? []))
      }
    }
  }
  if (Array.isArray(record.impacts)) {
    for (const impact of record.impacts) {
      if (impact && typeof impact === 'object' && Array.isArray((impact as { evidenceRefs?: unknown }).evidenceRefs)) {
        refs.push(...((impact as { evidenceRefs: AgentSafeEvidenceRef[] }).evidenceRefs ?? []))
      }
    }
  }
  if (record.evidenceRef && typeof record.evidenceRef === 'object') {
    refs.push(record.evidenceRef as AgentSafeEvidenceRef)
  }

  const deduped = new Map<string, AgentSafeEvidenceRef>()
  for (const ref of refs) {
    deduped.set(ref.evidenceRefId, ref)
  }
  return [...deduped.values()]
}

function computeConfidence(
  sourceCoverage: ReturnType<typeof buildSourceCoverageAsOf>,
  caveats: MarketIntelligenceQueryCaveat[]
): number {
  if (caveats.includes(MARKET_INTELLIGENCE_QUERY_CAVEATS.sentimentNotComputedAsOf)) return 0
  if (caveats.includes(MARKET_INTELLIGENCE_QUERY_CAVEATS.insufficientSourceCoverage)) return 0.2
  const included = sourceCoverage.filter((entry) => entry.includedInResult)
  if (included.length === 0) return 0.3
  const average = included.reduce((sum, entry) => sum + entry.confidence, 0) / included.length
  return Number(average.toFixed(2))
}

function resolveEvidenceTarget(
  pipeline: IntelligencePipeline,
  queryInput: EvidenceExcerptQueryInput,
  items: IntelligenceItem[],
  asOf: string
): { item?: IntelligenceItem; rawRecord?: ReturnType<IntelligencePipeline['listRawRecordSummaries']>[number] } {
  if (queryInput.itemId) {
    return { item: items.find((entry) => entry.itemId === queryInput.itemId) }
  }

  if (queryInput.evidenceRefId) {
    const item = items.find((entry) => entry.itemId === queryInput.evidenceRefId)
    if (item) return { item }
    const rawRecord = pipeline
      .listRawRecordSummaries()
      .find(
        (entry) =>
          entry.rawRecordId === queryInput.evidenceRefId && isVisibleAsOf(VISIBLE_AT.rawRecord(entry), asOf)
      )
    if (rawRecord) return { rawRecord }
  }

  if (queryInput.impactId) {
    const impact = pipeline
      .listImpacts()
      .find((entry) => entry.impactId === queryInput.impactId && isVisibleAsOf(VISIBLE_AT.impact(entry), asOf))
    if (impact) {
      return { item: items.find((entry) => entry.itemId === impact.itemId) }
    }
  }

  if (queryInput.clusterId) {
    const cluster = pipeline
      .listClusters()
      .find(
        (entry) =>
          entry.clusterId === queryInput.clusterId && isVisibleAsOf(entry.lastDetectedAt, asOf)
      )
    const item =
      (cluster ? items.find((entry) => entry.itemId === cluster.primaryItemId) : undefined) ??
      items.find((entry) => entry.clusterId === queryInput.clusterId)
    if (item) return { item }
  }

  return {}
}
