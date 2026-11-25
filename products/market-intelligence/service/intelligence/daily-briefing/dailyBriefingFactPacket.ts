import type { CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import type { OpenInterestHistoryResult } from '../../../contracts/openInterestHistory'
import type {
  CapitalConditionsSnapshotResult,
  FearGreedSnapshotResult,
  FundingRateHistoryResult
} from '../../../contracts/intelligenceQueryContracts'
import type { AgentEvidenceRef, AnalysisConclusionDirection, AnalysisSummary, Prediction } from '../../../contracts/marketAnalysisContracts'
import type { BriefingPriorConclusion, DailyBriefingPeriodKind, DailyBriefingRunTrigger } from '../../../contracts/dailyBriefing'
import type { MarketIntelligencePublicQueryService } from '../public-query/publicQueryService'
import type { NewsSentimentItemView } from '../news-sentiment/newsSentimentQuery'
import type { BriefingCalendarFreshnessReading } from './dailyBriefingCalendarCatchUp'
import type { UsEquityTradingDayClosures } from '../macro-calendar/usEquityTradingDayClosures'

/**
 * The frozen inputs of one edition, before selection and rendering.
 *
 * The collector (the service that talks to the existing queries) produces this; the pure document
 * builder consumes it. Keeping the two apart is what lets the builder be tested without a clock,
 * a store or a source, and keeps every query failure a stated gap instead of a thrown error.
 */
export type DailyBriefingCalendarState = 'available' | 'unavailable' | 'source-disabled'

export type DailyBriefingCalendarEvent = Readonly<{
  eventKey: string
  title: string
  titleKey?: string
  /**
   * 标准表那一行的指标码（`country|metric|period|firstScheduledDate` 里的 `metric`）——只有
   * 按码成行的来源才带。一级指标排期靠它认人（`dailyBriefingTier1Upcoming`），界面上不显示，
   * 也不许拿它当显示名：名字是 `title`。
   */
  metricKey?: string
  countryCode?: string
  countryName?: string
  /**
   * 排序/分栏用的位置。官方公布了时刻时就是那个时刻；只公布了日期时是那一天的 UTC 零点——
   * 一律配 `releaseTimeNotPublished`，**任何界面都不许把它印成时刻**（`MI-1-R39` §4）。
   */
  scheduledAt: string
  /** 官方只公布了日期、没有公布时刻：印刷只给 `releaseDate` + 「发布时间未公布」。 */
  releaseTimeNotPublished?: true
  /** 与 `releaseTimeNotPublished` 成对：来源公布的日期（`YYYY-MM-DD`，不是瞬时）。 */
  releaseDate?: string
  /**
   * 重要度：**可缺省**（Chief 2026-11-14）。源没说这个字段就没有值——`undefined` 是「来源未提供」，
   * 与 `'low'` 不是一回事：任何按重要性筛的空结果都不许渲染成「没有发生」。
   */
  importance?: 'high' | 'medium' | 'low'
  lifecycleState: 'scheduled' | 'released' | 'cancelled'
  category: 'economic-indicator' | 'financial-event' | 'central-bank-activity'
  actual?: string
  previous?: string
  consensus?: string
  surprise: Readonly<{
    direction: 'beat' | 'miss' | 'inline' | 'consensus-unavailable'
    value?: number
    unit?: 'pp' | 'relative-percent'
    reason?: string
  }>
}>

export type DailyBriefingConclusionInput = Readonly<{
  summary: AnalysisSummary
  predictions: readonly Prediction[]
  /** The timeline node's own direction; the legacy fallback when the summary has no structured conclusion. */
  occurredAt: string
  direction?: AnalysisConclusionDirection | null
  evidenceRefs?: readonly AgentEvidenceRef[]
}>

export type DailyBriefingFactPacket = Readonly<{
  asOf: string
  windowStart: string
  windowEnd: string
  /** The statistical window the packet was read for, in hours, as configured at generation time. */
  windowHours: number
  locale: 'zh-CN' | 'en-US'
  timeZone: string
  /**
   * Which period this run is for, and why it ran. Carried on the packet so the document builder does
   * not have to guess: after periods got their own ids, a literal `default` here would file every
   * edition under the wrong period. Absent on older callers/fixtures, and then the builder's
   * fallback applies.
   */
  periodId?: string
  /** The nominal cutoff of this period; absent means the window end. */
  periodTime?: string
  periodKind?: DailyBriefingPeriodKind
  runTrigger?: DailyBriefingRunTrigger
  conclusion: DailyBriefingConclusionInput | null
  /**
   * Every earlier AI conclusion inside the window, oldest first. These are claims the editor may
   * weigh, never facts: their numbers do not become evidence and cannot be cited as such.
   */
  priorConclusions?: readonly BriefingPriorConclusion[]
  news: Readonly<{
    state: 'available' | 'empty' | 'unavailable' | 'source-disabled'
    items: readonly NewsSentimentItemView[]
  }>
  /** 今天哪些新闻源静默/连续失败（schema 15）：冻结事实，右列只读它。 */
  newsSources?: readonly import('../../../contracts/dailyBriefing').BriefingNewsSource[]
  calendar: Readonly<{
    state: DailyBriefingCalendarState
    events: readonly DailyBriefingCalendarEvent[]
  }>
  /**
   * How old the calendar was when this run judged it, plus the catch-up it ran first (`A0.8`).
   *
   * Read once, before the month query, so the empty section's reason comes from the same reading the
   * run used. Absent on older callers and fixtures: then the section may only say "not readable".
   */
  calendarFreshness?: BriefingCalendarFreshnessReading
  /**
   * 交易日口径的事实（R47 §6.1）：确认过的休市日 + 半日市收盘时刻。读不到就是缺席——
   * 日报行按规则判并在 `tradingDayBasis` 里说 `'rule'`，不把近似冒充成源给的事实。
   */
  tradingDayClosures?: UsEquityTradingDayClosures
  /**
   * 两级取值的计数（`A0.12`）：第一级回查了几条事件、第二级真的发了几次搜索。
   * 留在 fact 层供用例与排查读，不进文档、不呈现给读者。
   */
  macroValueCounts?: Readonly<{ calendarCalls: number; webCalls: number }>
  /** 这些事件的实际值是联网取到的（`02` v2.128）：文档据此在值后标「（网页）」。 */
  macroWebValueKeys?: readonly string[]
  /** 两个来源说两个数的事件键：值格整格不渲染，右列留一条冲突缺口。 */
  macroValueConflicts?: readonly string[]
  readings: Readonly<{
    fearGreed: FearGreedSnapshotResult
    funding: FundingRateHistoryResult
    capital: CapitalConditionsSnapshotResult
  }>
  positioning?: OpenInterestHistoryResult
  policyPath?: import('../policy-path/policyPathQueryService').PolicyPathReading
  market: Readonly<{
    crossAsset?: CrossAssetSnapshot
    /**
     * Why the cross-asset read came back empty, when it did: `not-wired`, `threw:<message>` or
     * `rejected:<field>`. In-memory only — it reaches the agent's gap sentence, never the stored
     * document, so no schemaVersion moves.
     */
    crossAssetFailure?: string
    macroMarket?: NonNullable<ReturnType<MarketIntelligencePublicQueryService['queryMacroMarketSnapshot']>>
    macroRates?: NonNullable<ReturnType<MarketIntelligencePublicQueryService['queryMacroRatesSnapshot']>>
  }>
  enabled: Readonly<{
    fearGreed: boolean
    funding: boolean
    stablecoin: boolean
    etf: boolean
    calendar: boolean
  }>
}>
