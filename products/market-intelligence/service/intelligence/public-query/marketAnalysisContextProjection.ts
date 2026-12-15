import { computeEtfCumulativeFlow } from '../../../contracts/etfFlows'
import type { MarketDivergenceResult } from '../../../contracts/marketDivergence'
import type { OpenInterestHistoryResult } from '../../../contracts/openInterestHistory'
import { resolvePositioningState } from '../../../contracts/openInterestPositioning'
import { longShortRatioPolicy, type LongShortRatioResult, type LongShortRatioSeriesId } from '../../../contracts/longShortRatio'
import type { FootprintDensityResult } from '../../../contracts/footprintDensity'
import {
  FUTURES_CROWDING_FACT_METRICS, footprintDistancePercent, type FuturesCrowdingSnapshotData
} from '../../../contracts/futuresCrowdingFacts'

import {
  MARKET_ANALYSIS_CONTRACT_POLICY,
  MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT,
  MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT,
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS,
  isMarketAnalysisCanonicalUtc,
  type AgentFact,
  type AnalysisDomain,
  type AnalysisFreshness,
  type MarketAnalysisContextInput,
  type MarketAnalysisCrossAssetInstrument,
  type MarketAnalysisDomainAccess,
  type MarketAnalysisQueryState,
} from '../../../contracts/marketAnalysisContracts'
import type {
  AgentSafeEvidenceRef,
  CapitalConditionsSnapshotResult,
  FundingRateHistoryResult,
} from './queryContracts'
import { marketCalendarPublicPolicy } from '../../../contracts/macro/marketCalendarQueryContracts'
import { assessMarketCalendarSurprise } from '../../../contracts/macro/marketCalendarSurprise'
import { calendarFactMetricNames } from '../../../contracts/macro/calendarReaderEnteredFacts'
import { analysisModelVocabulary } from '../analysis/analysisModelVocabulary'
import type { MacroEconomicCalendarMonthResult } from '../macro-calendar/macroEconomicCalendarQueryService'
import type {
  MacroCalendarProviderObservation,
  MacroCalendarProviderObservationSet
} from '../macro-calendar/marketCalendarObservationNormalization'
import type { AgentEvidenceRef } from '../../../contracts/marketAnalysisContracts'
import type { CrossAssetRange, CrossAssetSnapshot } from '../../../contracts/crossAssetObservationContracts'
import { crossAssetAnalysisWindowPolicy } from '../cross-asset/crossAssetAnalysisWindows'
import { hashSafeEvidenceIdentity } from './marketAnalysisContextSupport'
import { observation, type MarketAnalysisDomainObservation } from './domainObservationMerge'
// 公开面照旧从这里出去：跨资产投影搬了家，调用方不必改。
export { projectCrossAsset } from './crossAssetFactProjection'

export { observation }
export type { MarketAnalysisDomainObservation }

const CONTEXT_FACT_CONFIDENCE = 1

export function defaultObservation(domain: AnalysisDomain): MarketAnalysisDomainObservation {
  return Object.freeze({
    queryState: domain === 'cross-asset' ? 'not-comparable' : 'missing',
    freshness: 'missing',
    factCount: 0,
    evidenceCount: 0,
    caveats: ['query-not-run']
  })
}

export function isContextInput(value: unknown): value is MarketAnalysisContextInput {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype || Object.getOwnPropertySymbols(value).length > 0) return false
    const keys = Object.keys(value)
    if (!keys.every(key => ['eventGroupId', 'asOf', 'domains', 'maxFacts'].includes(key))) return false
    const candidate = value as Record<string, unknown>
    return typeof candidate.eventGroupId === 'string' && candidate.eventGroupId.length > 0 && candidate.eventGroupId.length <= 200 &&
      isMarketAnalysisCanonicalUtc(candidate.asOf) && Date.parse(candidate.asOf) <= Date.now() &&
      (candidate.domains === undefined || Array.isArray(candidate.domains)) &&
      (candidate.maxFacts === undefined || typeof candidate.maxFacts === 'number')
  } catch {
    return false
  }
}

export function normalizeContextMaxFacts(value: number | undefined): number | undefined {
  if (value === undefined) return MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems
  return Number.isSafeInteger(value) && value > 0 ? Math.min(value, MARKET_ANALYSIS_CONTRACT_POLICY.maximumCollectionItems) : undefined
}

/**
 * How many daily ETF flow rows one asset contributes to the analysis snapshot.
 *
 * The long window is carried by the cumulative facts (the 5- and 20-trading-day totals); the daily
 * rows only carry the recent rhythm, which is why five is enough and why the number is not tied to
 * how many rows the panel draws. A panel view change must not silently rewrite what the model reads,
 * so the two numbers are given two names: the snapshot query keeps its own row cap.
 *
 * The rows arrive in ascending `tradingDate` order (the ETF window validates that), so the newest
 * five are the tail. Re-sorting here would be a second implementation of an ordering the window
 * already guarantees.
 */
export const analysisRowsPerAsset = 5

/**
 * 分析快照要的累计窗口：3 日看突变（ETF 这条腿的加速度），5 日 / 20 日看趋势。
 *
 * **故意不与面板共用** `etfFlowPolicy.cumulativeWindows`（`[5, 20]`）。面板多一格是读者可见变化，
 * 要走产品与界面点头；模型多一条事实不是。两个数字各取一个名字，理由同 `analysisRowsPerAsset`：
 * 「面板怎么画」不许悄悄改写「模型读到什么」。
 *
 * 三个窗口都走契约层同一条求和（`computeEtfCumulativeFlow`）：尾部必须连续美股交易日，凑不齐就
 * `complete: false`，这里不发这条事实——短窗顶长窗是另一个数穿了同一个名字。
 */
export const analysisEtfCumulativeWindows = Object.freeze([3, 5, 20] as const)

function projectEtfDailyFlows(asset: { asset: 'BTC' | 'ETH'; rows: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt: string }>[] }, sourceId: string, asOf: string, facts: AgentFact[]): number {
  const rows = asset.rows.slice(-analysisRowsPerAsset)
  for (const row of rows) facts.push(fact('capital', asset.asset, 'etf-net-flow-usd', row.netFlowUsd, 'USD', sourceId, row.observedAt, asOf, 'comparable', row.tradingDate))
  return rows.length
}

/**
 * The cumulative windows are what carry the long view now that the daily rows are capped: a model
 * cannot total twenty daily rows it was never handed.
 *
 * Only a complete window becomes a fact. A five-day total summed over two days is a different
 * number wearing the same name, so it is not published at all — absence is the honest answer, and
 * the model is not asked to notice that `coveredDays` fell short.
 */
function projectEtfCumulativeFlows(asset: { asset: 'BTC' | 'ETH'; rows: readonly Readonly<{ tradingDate: string; netFlowUsd: number; observedAt: string }>[] }, sourceId: string, asOf: string, facts: AgentFact[]): number {
  const windows = computeEtfCumulativeFlow(asset.rows, analysisEtfCumulativeWindows)
  const newest = asset.rows.at(-1)
  if (!windows || !newest) return 0
  let projected = 0
  for (const window of windows) {
    if (!window.complete) continue
    facts.push(fact('capital', asset.asset, `etf-net-flow-${window.windowDays}d-usd`, window.netFlowUsd, 'USD', sourceId, newest.observedAt, asOf, 'comparable', `${window.windowDays}d`))
    projected += 1
  }
  return projected
}

export function projectCapital(result: CapitalConditionsSnapshotResult | undefined, divergence: MarketDivergenceResult | undefined, asOf: string, facts: AgentFact[], caveats: Set<string>, observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>): void {
  if (!result || result.state === 'unavailable') {
    observations.capital = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.capital = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  // 窗口不足的字段缺席 → 不产生这条事实，Analyst 看到的是「没有」，不是 0。
  const core = result.coreStablecoins
  const rows: ReadonlyArray<readonly [string, string, number, string]> = [
    ['stablecoins', 'current-usd', core.currentUsd, 'USD'],
    ...([['1d', core.change1dUsd], ['7d', core.change7dUsd], ['30d', core.change30dUsd]] as const)
      .flatMap(([window, value]) => value === undefined ? [] : [['stablecoins', `change-${window}-usd`, value, 'USD'] as const])]
  for (const [subject, metric, value, unit] of rows) facts.push(fact('capital', subject, metric, value, unit, 'defillama-stablecoins', result.coreStablecoins.observedAt, asOf, 'comparable'))
  const etfFactCount = result.etf.state === 'available'
    ? projectEtfDailyFlows(result.etf.btc, result.etf.sourceId, asOf, facts) + projectEtfDailyFlows(result.etf.eth, result.etf.sourceId, asOf, facts)
      + projectEtfCumulativeFlows(result.etf.btc, result.etf.sourceId, asOf, facts) + projectEtfCumulativeFlows(result.etf.eth, result.etf.sourceId, asOf, facts)
    : 0
  const caveat = result.etf.state === 'unavailable' ? 'etf-unavailable' : undefined
  if (caveat) caveats.add(caveat)
  // A divergence is a combination of legs that are already facts. It enters the domain of its
  // slowest leg, so the card and the model look the same sentence up in the same place.
  const divergenceFactCount = pushDivergenceFacts('capital', divergence, asOf, facts, ['liquidity-leverage', 'flows-price'])
  observations.capital = observation('available', 'fresh', rows.length + etfFactCount + divergenceFactCount, 0, caveat ? [caveat] : [])
}

export function projectFunding(result: FundingRateHistoryResult | undefined, positioning: OpenInterestHistoryResult | undefined, asOf: string, facts: AgentFact[], caveats: Set<string>, observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>): void {
  if (!result || result.state === 'unavailable') {
    observations.funding = observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable])
    return
  }
  if (result.state === 'empty') {
    observations.funding = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
    return
  }
  const points = [...result.btc.map(point => ['BTC', point] as const), ...result.eth.map(point => ['ETH', point] as const)]
  for (const [index, [asset, point]] of points.entries()) facts.push(fact('funding', asset, 'funding-rate-percent', point.ratePercent, 'percent', 'binance-futures-positioning', point.observedAt, asOf, 'comparable', `point-${index}`))
  projectPositioning(positioning, result, asOf, facts)
  const state = points.length ? 'available' : 'empty'
  const freshness = points.length ? 'fresh' : 'missing'
  const pointCaveat = points.length ? [] : [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]
  observations.funding = observation(state, freshness, points.length, 0, pointCaveat)
  if (!points.length) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
}

/**
 * Projects both macro calendar routes into one fact set: the official releases and the
 * normalized 0xRouter observations. A provider-only month is a usable macro route, but the
 * missing official evidence is still named as a caveat instead of being hidden.
 */
export function projectMacroCalendar(
  input: Readonly<{
    official: MacroEconomicCalendarMonthResult | undefined
    provider: MacroCalendarProviderObservationSet | undefined
    /** 标题按读者语言选（缺省中文：产品默认界面语言）。 */
    titleLocale?: 'zh-CN' | 'en-US'
  }>,
  asOf: string,
  facts: AgentFact[],
  evidenceRefs: Map<string, AgentEvidenceRef>,
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const official = input.official
  const officialEvents = official && official.state === 'available' && official.asOf === asOf ? official.events : undefined
  const providerEvents = input.provider?.observations ?? []
  for (const caveat of input.provider?.caveats ?? []) caveats.add(caveat)
  // 官方日历查询缺失不再等于「日历不可用」：标准表把官方与市场写在一起，官方行经同一个月查询
  // 进来。只有两路都没有事件时才报这条缺口，否则每次分析都会挂一条假的「不可用」。
  if (!officialEvents && providerEvents.length === 0) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
  const events: readonly MacroCalendarProviderObservation[] = dedupeEventLanguages(
    [...(officialEvents ?? []), ...providerEvents],
    input.titleLocale ?? 'zh-CN'
  )
  if (events.length === 0) {
    // 读成功但为空 = 空；一次都没读成 = 不可用。两者不许合并。
    const readable = officialEvents !== undefined || input.provider?.readState === 'available'
    observations.macro = readable
      ? observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty])
      : observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable])
    caveats.add(readable ? MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty : MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarUnavailable)
    return
  }
  let factCount = 0
  for (const event of events) {
    if (!event.detectedAt || event.detectedAt > asOf || event.providerIds.length === 0) continue
    const sourceId = event.providerIds[0]!
    const evidenceRefId = `macro-calendar:${sourceId}:${event.eventKey}`
    if (!evidenceRefs.has(evidenceRefId)) evidenceRefs.set(evidenceRefId, {
      evidenceRefId, sourceId, sourceLabel: sourceId, itemId: event.eventKey,
      occurredAt: event.scheduledAt ?? event.publishedAt ?? event.detectedAt, publishedAt: event.publishedAt ?? null,
      detectedAt: event.detectedAt, computedAt: asOf, visibleAt: asOf,
      excerptHash: `macro-${hashSafeEvidenceIdentity({ eventKey: event.eventKey, detectedAt: event.detectedAt, actual: event.actual?.displayValue ?? null, previous: event.previous?.displayValue ?? null })}`
    })
    /**
     * What this observation is called, when its subject cannot say it.
     *
     * The 0xRouter route sets `eventFamily` to the event *kind* (`economic-indicator`), so those
     * facts read as「经济指标 · 生命周期」 — the same sentence for every release. The observation's own
     * title is the reader-facing name, and it already carries its period (「9月零售销售(月率)」). A
     * title that is a registered key (`cpi`) is not a name, so the vocabulary answers that one.
     * Nothing is invented: no title and no registered name leaves the fact unnamed, and the reader's
     * change list keeps hiding it rather than printing a kind as if it were a name.
     */
    const subjectLabel = calendarSubjectIsAKind(event.eventFamily)
      ? analysisModelVocabulary.eventName[event.titleKey] ?? blankToUndefined(event.titleKey)
      : undefined
    const add = (metric: string, value: string | number | null, unit: string | null = null): void => {
      // The event key is the identity; `publishedAt`/`detectedAt` stay as the displayed and
      // as-of-filtered observation time only.
      facts.push(fact('macro', event.eventFamily, metric, value, unit, sourceId, event.publishedAt ?? event.detectedAt, asOf, 'comparable', event.eventKey,
        { identityFromEventOnly: true, ...(subjectLabel ? { subjectLabel } : {}) }))
      facts[facts.length - 1] = { ...facts[facts.length - 1]!, evidenceRefId }
      factCount += 1
    }
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.eventName, event.titleKey)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.lifecycleState, event.lifecycleState)
    add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledDate, event.scheduledDate, 'date')
    if (event.scheduledAt) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.scheduledAt, event.scheduledAt, 'UTC')
    if (event.officialReleaseDate) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.officialReleaseDate, event.officialReleaseDate, 'date')
    // 重要性档缺席就不写（源没给 ≠ low）：读者要问「盯哪几个时点」全靠它，从前根本没投影这一条。
    if (event.importance !== undefined) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.importance, event.importance)
    // 来源即指标名（v2 §5）：读者的数换名字，不并列（判据在 `calendarFactMetricNames` 一处）。
    const names = calendarFactMetricNames(event.valueSources)
    if (event.actual) add(names.actual, event.actual.displayValue, event.actual.unit ?? null)
    if (event.previous) add(MARKET_ANALYSIS_MACRO_CALENDAR_FACT_METRICS.previous, event.previous.displayValue, event.previous.unit ?? null)
    if (event.consensus) add(names.consensus, event.consensus.displayValue, event.consensus.unit ?? null)
    const surprise = assessMarketCalendarSurprise(event.actual, event.consensus)
    if (surprise.presentation) {
      add(names.surprise, surprise.presentation.value, surprise.presentation.unit)
    } else if (event.actual && event.consensus) {
      // Both sides exist but no displayable difference can be computed (unit form or a zero
      // denominator). A scheduled event with an expectation is not this case: it has no actual yet.
      caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.providerSurpriseNotComparable)
    }
    if (event.consensusState === 'unavailable') caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarConsensusUnavailable)
    if (names.readerEntered) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.readerEnteredValue)
    for (const eventCaveat of event.caveats) caveats.add(eventCaveat)
  }
  if (factCount === 0) {
    observations.macro = observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.macroCalendarEmpty)
    return
  }
  observations.macro = observation('available', 'fresh', factCount, factCount, [])
}

export function fact(domain: AnalysisDomain, subject: string, metric: string, value: string | number | null, unit: string | null, sourceId: string, observedAt: string | null, asOf: string, comparability: AgentFact['comparability'], identitySuffix = '', options: Readonly<{ identityFromEventOnly?: boolean; subjectLabel?: string; sourceUrl?: string }> = {}): AgentFact {
  // `identityFromEventOnly` is for observations whose collection instant changes on every
  // refresh (the 0xRouter macro route): with the instant in the identity, re-collecting the
  // same values produced a whole new set of facts, so the frozen "what changed" record read
  // as "everything removed + everything added" every 30 minutes. Domains whose time component
  // distinguishes data points (funding) keep the default.
  const identity = (options.identityFromEventOnly && identitySuffix
    ? [domain, subject, metric, identitySuffix]
    : [domain, subject, metric, observedAt ?? asOf, identitySuffix]).filter(Boolean).join('-')
  return {
    factId: `mi-fact-${identity}`.replace(/[^a-zA-Z0-9-]/g, '-'), domain, subject, metric, value, unit, sourceId, sourceLabel: sourceId, observedAt, asOf,
    freshness: 'fresh', confidence: CONTEXT_FACT_CONFIDENCE, comparability, evidenceRefId: null,
    // `subjectLabel` is how a fact is *said*, never which fact it is: it is not part of `factId`, and
    // the change diff compares values (design 141 §3.4). It exists for the calendar facts whose
    // subject is only their kind — `economic-indicator` tells a reader nothing about which release.
    ...(options.subjectLabel ? { subjectLabel: options.subjectLabel } : {}),
    ...(options.sourceUrl ? { sourceUrl: options.sourceUrl } : {})
  }
}

/** True while a calendar fact's subject is only the *kind* of calendar item it came from. */
function calendarSubjectIsAKind(family: string): boolean {
  return (marketCalendarPublicPolicy.kinds as readonly string[]).includes(family)
}

/** A title of spaces is not a name; the fact stays unnamed rather than labelled with whitespace. */
function blankToUndefined(value: string): string | undefined {
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Notional open interest, its 24-hour change and the state the two series make together.
 *
 * Three facts per asset, not a point per bucket: the series is 672 rows, the analysis needs the
 * level, the direction and the read. The identity is fixed (`latest`) so a moving number shows
 * up as `changed` in the snapshot diff instead of "everything removed, everything added" every
 * fifteen minutes.
 */
function projectPositioning(positioning: OpenInterestHistoryResult | undefined, funding: FundingRateHistoryResult, asOf: string, facts: AgentFact[]): void {
  if (!positioning || positioning.state !== 'available' || funding.state !== 'available') return
  for (const [asset, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
    const points = positioning[asset]
    const latest = points.at(-1)
    if (latest) {
      facts.push(fact('funding', subject, 'open-interest-notional-usd', latest.notionalUsd, 'USD', positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
    const change = positioning.change?.[asset]
    if (latest && change?.h24Pct !== undefined) {
      facts.push(fact('funding', subject, 'open-interest-change-24h-pct', change.h24Pct, 'percent', positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
    const rates = funding[asset]
    const state = resolvePositioningState({
      notionalChange24hPct: change?.h24Pct,
      fundingNowPct: rates.at(-1)?.ratePercent,
      fundingAgoPct: rates.at(-4)?.ratePercent
    })
    if (latest && state) {
      facts.push(fact('funding', subject, 'positioning-state', state, null, positioningSourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
    }
  }
}

/**
 * 合约拥挤度进快照（2026-12-07，用户拍板、架构师定条件）：**只进第 1 问、只作上下文**。
 *
 * 两条纪律写在这里，代码里不许放宽：
 * - 每条都按资产各一条（3 个比值 + 4 个最密带数 = 7 条 × 2），`identityFromEventOnly + latest`：
 *   `observedAt` 不进 factId，否则每小时换 id，change 记录会一直报「旧的删了、新的加了」。
 * - 最密带的四个数**原子产出**：band 缺就整组不出（share / distance 离开 band 没有意义）；
 *   现价缺时只不出 distance，其余三条照出，并记「位置判不了」的缺口。
 */
export function projectFuturesCrowding(input: Readonly<{
  /** 这台机器有没有配 0xRouter。没配不是错误，只是没有这项能力。 */
  configured: boolean
  /** **只读库**的快照（不现取）：过期就是缺口，不许在分析里临时补一份。 */
  snapshot?: FuturesCrowdingSnapshotData
  latestClosePrice?: Readonly<Partial<Record<'btc' | 'eth', number>>>
}>, asOf: string, facts: AgentFact[], caveats: Set<string>): void {
  if (!input.configured) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingNotConfigured)
    return
  }
  const snapshot = input.snapshot
  if (snapshot === undefined || snapshot.state === 'unavailable') {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingUnavailable)
    return
  }
  let wroteAny = false
  for (const [asset, subject] of [['btc', 'BTC'], ['eth', 'ETH']] as const) {
    const latest = snapshot.ratios?.[asset]
    if (latest !== undefined) {
      const push = (metric: string, value: number): void => {
        facts.push(fact('funding', subject, metric, value, null,
          longShortRatioPolicy.sourceId, latest.observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
        wroteAny = true
      }
      push(FUTURES_CROWDING_FACT_METRICS.ratioTopPositions, latest.topPositions)
      push(FUTURES_CROWDING_FACT_METRICS.ratioTopAccounts, latest.topAccounts)
      push(FUTURES_CROWDING_FACT_METRICS.ratioAllAccounts, latest.allAccounts)
    }
    const densest = snapshot.footprint?.[asset]
    if (densest !== undefined) {
      const observedAt = latest?.observedAt ?? asOf
      const push = (metric: string, value: number, unit: string | null): void => {
        facts.push(fact('funding', subject, metric, value, unit, footprintSourceId, observedAt, asOf, 'comparable', 'latest', { identityFromEventOnly: true }))
        wroteAny = true
      }
      // 最密带的四个数**原子产出**：band 缺就整组不出。
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestLowUsd, densest.lowPrice, 'USD')
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestHighUsd, densest.highPrice, 'USD')
      push(FUTURES_CROWDING_FACT_METRICS.footprintDensestSharePercent, densest.sharePercent, 'percent')
      const price = input.latestClosePrice?.[asset]
      if (typeof price === 'number' && Number.isFinite(price) && price > 0) {
        push(FUTURES_CROWDING_FACT_METRICS.footprintDensestDistancePct,
          footprintDistancePercent(price, densest.lowPrice, densest.highPrice), 'percent')
      } else {
        caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingPositionUnknown)
      }
    }
  }
  if (!wroteAny) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.futuresCrowdingEmpty)
}

const footprintSourceId = '0xrouter'

/** 系列 id → metric 名（三条用同一套映射，新增系列时这里会先报类型错）。 */
function ratioMetricOf(series: LongShortRatioSeriesId): keyof typeof FUTURES_CROWDING_FACT_METRICS {
  if (series === 'topPositions') return 'ratioTopPositions'
  if (series === 'topAccounts') return 'ratioTopAccounts'
  return 'ratioAllAccounts'
}

const positioningSourceId = 'binance-futures-positioning'

const divergenceAnchorSource: Readonly<Record<string, string>> = {
  'liquidity-leverage': 'defillama-stablecoins',
  'flows-price': '0xrouter',
  'narrative-price': 'fear-greed'
}

/**
 * One fact per diverging pair, in the domain of the leg that defines its window.
 *
 * The value is the pair's direction (`bearish` / `bullish` / `unpriced`), not a number: the two
 * readings that produced it are already facts of their own, and the new information is that they
 * point opposite ways. `identityFromEventOnly` keeps a re-run of the same day from reading as a
 * new fact each time.
 */
export function pushDivergenceFacts(domain: AnalysisDomain, divergence: MarketDivergenceResult | undefined, asOf: string, facts: AgentFact[], pairs: readonly string[]): number {
  if (!divergence || divergence.state !== 'available') return 0
  // An unusual reading is handed to the written analysis: the card publishes the rule answer, and
  // the page's AI summary is the only place a model explains it.
  if (divergence.escalated) {
    facts.push(fact(domain, 'divergence', 'divergence-escalation', divergence.rows.length, null, 'market-divergence', divergence.asOf, asOf, 'comparable', 'escalation', { identityFromEventOnly: true }))
  }
  let count = 0
  for (const row of divergence.rows) {
    if (!pairs.includes(row.pairId)) continue
    const oldest = row.legs.reduce<string>((instant, leg) => (leg.observedAt < instant ? leg.observedAt : instant), row.legs[0]!.observedAt)
    facts.push(fact(domain, 'divergence', `divergence-${row.pairId}`, row.direction, null, divergenceAnchorSource[row.pairId] ?? 'market-divergence', oldest, asOf, 'comparable', row.pairId, { identityFromEventOnly: true }))
    count += 1
  }
  return count + (divergence.escalated ? 1 : 0)
}

/** 标题书写脚本（判断是否同一种语言）与数值键（机器值优先，缺席=null）：都只服务于下面的合并判据。 */
const titleLocaleOf = (title: string): 'zh-CN' | 'en-US' => /[\u3400-\u9fff]/u.test(title) ? 'zh-CN' : 'en-US'

const machineValueOf = (v: Readonly<{ displayValue: string; numericValue?: number }> | null | undefined): string =>
  v === null || v === undefined ? 'null' : String(v.numericValue ?? v.displayValue)

/**
 * 同一场发布的中英两次落库：**同一天 + 同一分钟 + 三个数值全同**才合并（Chief 2026-12-09 拍）。
 * 数值只要有一项不同就两条都留——同一分钟里真有两场不同发布时，并错比重复更糟；
 * 不用「同族 + 同一时刻」硬规则，那正是会误并的口子。语言只看标题书写脚本，标题按读者语言选。
 */
export function dedupeEventLanguages(
  events: readonly MacroCalendarProviderObservation[], preferred: 'zh-CN' | 'en-US'
): readonly MacroCalendarProviderObservation[] {
  const kept: MacroCalendarProviderObservation[] = []
  const firstByKey = new Map<string, MacroCalendarProviderObservation>()
  for (const event of events) {
    const key = [event.scheduledDate, (event.scheduledAt ?? '').slice(0, 16),
      machineValueOf(event.actual as never), machineValueOf(event.consensus as never), machineValueOf(event.previous as never)].join('|')
    const first = firstByKey.get(key)
    if (first === undefined) { firstByKey.set(key, event); kept.push(event); continue }
    if (titleLocaleOf(first.titleKey) === titleLocaleOf(event.titleKey)) { kept.push(event); continue }
    if (titleLocaleOf(event.titleKey) === preferred) {
      const at = kept.indexOf(first)
      if (at >= 0) kept.splice(at, 1, event)
      firstByKey.set(key, event)
    }
  }
  return kept
}

