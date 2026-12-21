import type { OptionSkewStoreRead } from '@capabilities/sentiment'

import type { IntelligencePipeline } from '@capabilities/data-sources'
import { getIntelligenceSourceDefinition, listIntelligenceSourceDefinitions } from '@capabilities/data-sources/browser'
import type {IntelligenceSourceDefinition } from '@capabilities/data-sources'
import { crossAssetNotWired, crossAssetRejected, crossAssetThrew, readCrossAssetFailure, recordCrossAssetFailure } from '@capabilities/market-watch'
import { parseCrossAssetSnapshot, type CrossAssetRange, type CrossAssetSnapshot } from '@capabilities/market-watch/browser'
import { createIntelligenceReadPort } from '@capabilities/intelligence'
import {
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
import { configureSentimentReadPorts, queryFearGreedSnapshot, querySentimentOptionsCard } from '@capabilities/sentiment'
import type { DvolIndex, DvolReadResult } from '@capabilities/sentiment/browser'
import { queryFundingRateHistoryAsync, queryOpenInterestHistoryAsync } from '@capabilities/derivatives'
import type { LongShortRatioResult } from '@capabilities/derivatives'
import type { LiquidationMapReferenceResult } from '@capabilities/derivatives'
import type { FootprintDensityResult } from '@capabilities/derivatives'
import { openInterestUnavailable, type OpenInterestHistoryResult } from '@capabilities/derivatives/browser'
import { divergenceUnavailable, type MarketDivergenceResult } from '@capabilities/market-watch/browser'
import { queryMarketDivergenceAsync, readSentimentLeg, type DivergenceLegReader } from '@capabilities/market-watch'
import {
  attachModuleSignals,
  createMacroReadPort,
  setMacroResearchHistoryAsOfQuery,
  setMacroResearchMarketSnapshotQuery,
  setMacroResearchPolicyPathQuery,
  setMacroResearchRatesSnapshotQuery,
  type SignalAnalysisReader
} from '@capabilities/macro-research'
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
import type { createCapitalConditionsSnapshotQueryService } from '@capabilities/funds-ledger'
import type { MacroEconomicCalendarMonthResult } from '@capabilities/event-watch'
import type {
  MacroHistoryAsOfQuery,
  MacroHistoryAsOfRequest,
  MacroHistoryAsOfResult
} from '@capabilities/briefing'
import type { MacroMarketSnapshot } from '@capabilities/market-watch'
import type { MacroRatesSnapshot } from '@capabilities/macro-research'
import type { MarketCalendarPage } from '@capabilities/event-watch/browser'
import type { MarketCalendarFreshness } from '@capabilities/event-watch/browser'
import { createCalendarReadPort, type MarketCalendarBinding } from '@capabilities/event-watch'
import type { UsEquityTradingDayClosures } from '@capabilities/event-watch/browser'
import type { PolicyPathContextRead } from '@capabilities/macro-research'

export const intelligenceSourceCoveragePolicy = Object.freeze({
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
  setMacroHistoryAsOfQuery: (query: Pick<MacroHistoryAsOfQuery, 'read'> | undefined) => void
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
  // 日历读口归 event-watch、宏观/政策读口归 macro-research（§4.1.19 ①）：这里只保留装配与其余域。
  const calendarReadPort = createCalendarReadPort({
    ...(input.macroEconomicCalendarQuery === undefined ? {} : { macroEconomicCalendarQuery: input.macroEconomicCalendarQuery }),
    ...(input.marketCalendarQuery === undefined ? {} : { marketCalendarQuery: input.marketCalendarQuery })
  })
  const macroReadPort = createMacroReadPort()
  // 情报六条读口归 intelligence（§4.1.20.2）：这里只保留装配，策略与源目录由能力读口注入。
  const intelligenceReadPort = createIntelligenceReadPort({
    pipeline: input.pipeline,
    listSourceDefinitions,
    sourceCoveragePolicy: intelligenceSourceCoveragePolicy
  })
  let crossAssetQuery: CrossAssetQuery | undefined
  let newsSentimentQuery: { query: (input: NewsSentimentQuery) => Promise<NewsSentimentView> } | undefined
  let optionSkewReader: (() => OptionSkewStoreRead) | undefined
  let vixRecentReader: (() => readonly Readonly<{ atMs: number; value: number }>[]) | undefined
  let dvolReader: ((index: DvolIndex) => DvolReadResult) | undefined
  let btcDayCloseReader: ((day: string, asOfMs: number) => Readonly<{ value: number; observedAt: string }> | undefined) | undefined
  // 情绪公开读口（manifest readPorts）与产品查询面绑同一份晚绑定：统一端口路径取到同一数据。
  const sentimentReadPort = configureSentimentReadPorts({
    pipeline: input.pipeline,
    readSkewReadiness: () => getIntelligenceSourceDefinition('deribit-options')?.readiness
  })

  const service = {
    ...intelligenceReadPort,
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
    ...calendarReadPort,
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
    ...macroReadPort,
    // 能力公开读口（manifest `readPorts`）与产品查询面绑同一份晚绑定：统一端口路径取到同一数据。
    setMacroMarketSnapshotQuery(query) {
      macroReadPort.setMacroMarketSnapshotQuery(query)
      setMacroResearchMarketSnapshotQuery(query)
    },
    setMacroRatesSnapshotQuery(query) {
      macroReadPort.setMacroRatesSnapshotQuery(query)
      setMacroResearchRatesSnapshotQuery(query)
    },
    setMacroHistoryAsOfQuery(query) {
      macroReadPort.setMacroHistoryAsOfQuery(query)
      setMacroResearchHistoryAsOfQuery(query)
    },
    setPolicyPathQuery(query) {
      macroReadPort.setPolicyPathQuery(query)
      setMacroResearchPolicyPathQuery(query)
    },
    setOptionSkewReader(reader) {
      optionSkewReader = reader
      sentimentReadPort?.setOptionSkewReader(reader)
    },
    /** VIX 日频读数（宏观市场存储的最近 N 行）。晚绑定：存储在本服务之后才建好。 */
    setVixRecentReader(reader) {
      vixRecentReader = reader
      sentimentReadPort?.setVixRecentReader(reader)
    },
    /** DVOL 只读读数（Deribit）：偏斜那组采集装配好后晚绑定；界面「未接」与「没有读数」是两句话。 */
    setDvolReader(reader) {
      dvolReader = reader
      sentimentReadPort?.setDvolReader(reader)
    },
    /** 卡底那句用的 BTC 日收盘：等市场状态的共享读取函数注入；不进分析快照。 */
    setBtcDayCloseReader(reader) {
      btcDayCloseReader = reader
      sentimentReadPort?.setBtcDayCloseReader(reader)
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
