import { MARKET_ANALYSIS_CONTEXT_CAVEATS } from '@capabilities/briefing/browser'
import type { AgentFact } from '@platform/ai/analysis-run/contracts/analysisEvidence'
import { fact, mergeDomainObservation, observation, type MarketAnalysisDomainObservation } from '@capabilities/shared-contracts'
import {
  macroMarketSnapshotPublicPolicy,
  type MacroMarketSnapshotReading
} from '../contracts/macroMarketSnapshotContracts'
import { goldLivePolicy } from '../macro-market/goldLivePolicy'
import { macroMarketPolicy } from '../macro-market/macroMarketPolicy'
import type { MacroMarketSnapshot } from '../macro-market/macroMarketSnapshotQuery'
import type { MacroMarketWindow } from '../macro-market/macroMarketReturns'

/**
 * 市场状态快照的宏观市场（美元/黄金）投影：与 macro-research 公开投影同源同码，
 * 先落本包供 buildSnapshot 使用；等 macro-research 的公开入口导出该投影后改为直接引用。
 */

export const MACRO_MARKET_FACT_METRICS = Object.freeze({
  dollarIndexLevel: 'dollar-index-level',
  /** The dollar's change over the snapshot's own window, in percent. */
  dollarIndexReturn: (window: MacroMarketWindow) => `dollar-index-return-${window}`,
  goldPrice: 'gold-price-usd-oz',
  /**
   * Gold's change over one of the snapshot's own windows, in percent.
   *
   * 2026-12-14 真机（周档 `mi-ar-3dede523`）：读者拿到的是「黄金只给了价位 3686.96，没有变化读数」，
   * 于是周档凑不出环境。走势本身是算得出来的——`macroMarketSnapshotQuery` 给每条序列都算了全部窗口
   * （`returns`），只有这里的投影把它丢了。窗口只投影周档要用的那两档，多出来的不进上下文。
   */
  goldReturn: (window: MacroMarketWindow) => `gold-return-${window}`
} as const)

/** 黄金变化读数只给这两档：周档要「过去三天」判环境，24 小时与 7 天是它两侧最近的窗口。 */
const goldReturnWindows: readonly MacroMarketWindow[] = Object.freeze(['24h', '7d'])

/**
 * The caveat that must ride with every macro-market fact.
 *
 * Twelve Data answers with a provider time series whose bars close at the provider's cadence, and the
 * product's own 15-minute synthesis of the dollar is a further step away from the licensed index.
 * Both labels travel as source caveats in the admission matrix, and this projection repeats them in
 * the context's caveat set so a model reading the fact list still sees them.
 */
export const MACRO_MARKET_READ_CAVEAT = 'provider-time-series'

type Projection = Readonly<{
  asOf: string
  facts: AgentFact[]
  caveats: Set<string>
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
}>

/**
 * Projects the collected macro snapshot (the dollar row and gold) into analysis facts.
 *
 * The snapshot is the *same* answer the dashboard's 市场状态 block reads: the dollar row resolved to
 * the licensed `dxy-real` when it is fresh and to the labelled `dxy-synthetic` otherwise, and gold's
 * stored `xau-usd` level. Nothing is derived here beyond the window returns the snapshot itself
 * carries, and nothing is stated as current that the analysis clock has not reached.
 *
 * The dollar's own freshness bound is applied a second time, deliberately: `createMacroMarketSnapshotQuery`
 * already falls back to the synthesis when the real feed stops, but a projection that trusted a
 * reading nobody refreshed would print yesterday's level with today's `asOf`. A real reading older
 * than `dollarIndexFreshnessMs` is dropped rather than restated as current, and the domain is marked
 * `stale` — "宁可缺，不编造" for an expired source.
 */
export function projectMacroMarket(
  snapshot: MacroMarketSnapshot | undefined,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<'macro', MarketAnalysisDomainObservation>>
): void {
  const projection: Projection = { asOf, facts, caveats, observations }
  const view = readableView(snapshot, asOf)
  if (!view) {
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable)
    observations.macro = mergeDomainObservation(observations.macro,
      observation('unavailable', 'unavailable', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryUnavailable]))
    return
  }
  if (view.readings.length === 0) {
    observations.macro = mergeDomainObservation(observations.macro,
      observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty]))
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
    return
  }

  const asOfMs = Date.parse(asOf)
  const dollar = resolveDollar(view.readings, asOfMs)
  const gold = view.readings.find(reading => reading.seriesId === macroMarketSnapshotPublicPolicy.series.gold)
  if (dollar.state === 'stale') caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale)
  if (dollar.reading) projectDollar(dollar.reading, dollar.synthetic, projection)
  if (gold) projectGold(gold, asOfMs, projection)
  if (dollar.reading || gold) caveats.add(MACRO_MARKET_READ_CAVEAT)

  const factCount = facts.filter(entry => entry.sourceId === macroMarketPolicy.sourceId).length
  const queryState = factCount > 0 ? 'available' as const : dollar.state === 'stale' ? 'stale' as const : 'empty' as const
  const freshness = factCount > 0 ? 'fresh' as const : dollar.state === 'stale' ? 'stale' as const : 'missing' as const
  const readCaveats = [...new Set([
    ...(factCount > 0 ? [MACRO_MARKET_READ_CAVEAT] : []),
    ...(dollar.synthetic ? [macroMarketSnapshotPublicPolicy.caveats.syntheticDollarIndex] : []),
    ...(dollar.state === 'stale' ? [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryStale] : [])
  ])]
  observations.macro = mergeDomainObservation(observations.macro, observation(queryState, freshness, factCount, 0, readCaveats))
}

/** The reading the dollar row resolves to, plus whether that reading is this product's synthesis. */
function resolveDollar(
  readings: readonly MacroMarketSnapshotReading[],
  asOfMs: number
): Readonly<{ reading?: MacroMarketSnapshotReading; synthetic: boolean; state: 'available' | 'stale' | 'missing' }> {
  for (const seriesId of macroMarketSnapshotPublicPolicy.dollarIndexPreference) {
    const reading = readings.find(candidate => candidate.seriesId === seriesId)
    if (!reading) continue
    const synthetic = reading.synthetic === true
    // The synthesis has no freshness bound of its own: the snapshot only reaches for it after the
    // licensed feed stopped, so the row is a fallback rather than a stale real reading.
    if (synthetic) return { reading, synthetic, state: 'available' }
    if (dollarExpired(reading, asOfMs)) return { synthetic, state: 'stale' }
    return { reading, synthetic, state: 'available' }
  }
  return { synthetic: false, state: 'missing' }
}

/** Whether the licensed dollar reading has aged past its own bound on the analysis clock. */
function dollarExpired(reading: MacroMarketSnapshotReading, asOfMs: number): boolean {
  if (!Number.isFinite(asOfMs)) return false
  return asOfMs - reading.atMs > macroMarketSnapshotPublicPolicy.dollarIndexFreshnessMs
}

function projectDollar(reading: MacroMarketSnapshotReading, synthetic: boolean, projection: Projection): void {
  const suffix = synthetic ? 'synthetic' : 'real'
  projection.facts.push(fact(
    'macro', 'usd-index', MACRO_MARKET_FACT_METRICS.dollarIndexLevel, reading.level, 'index-point',
    macroMarketPolicy.sourceId, instant(reading.atMs), projection.asOf, 'comparable', suffix
  ))
  // The window returns the snapshot carries, and only those: a window the series could not answer is
  // absent rather than zero, exactly as the panel renders it.
  for (const window of macroMarketSnapshotPublicPolicy.windows) {
    const value = reading.returns[window]
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    projection.facts.push(fact(
      'macro', 'usd-index', MACRO_MARKET_FACT_METRICS.dollarIndexReturn(window), value, 'percent',
      macroMarketPolicy.sourceId, instant(reading.atMs), projection.asOf, 'comparable', suffix
    ))
  }
}

/**
 * Gold's latest price: the live tick when one is fresh, the stored level otherwise.
 *
 * Exactly one of the two is projected, so the model never reads a streamed tick and a collected bar
 * as two confirmations of one price. The tick is never used for a window return — it is not part of
 * the series those are computed from — and a tick older than the stream's own bound loses to the
 * stored bar. Both carry the tick's or the bar's own instant as `observedAt`, so the age is readable.
 */
function projectGold(reading: MacroMarketSnapshotReading, asOfMs: number, projection: Projection): void {
  const live = reading.live
  const livePrice = live === undefined ? Number.NaN : Number(live.price)
  // The price is re-checked here as well as at the wire boundary: a tick that is not a positive
  // decimal is not a price, and the row falls back to the stored bar instead of printing `0`.
  const liveUsable = live !== undefined && Number.isFinite(livePrice) && livePrice > 0 &&
    live.state === 'live' && live.atMs <= asOfMs && asOfMs - live.atMs <= goldLivePolicy.freshnessMs
  if (liveUsable && live) {
    projection.facts.push(fact(
      'macro', 'gold', MACRO_MARKET_FACT_METRICS.goldPrice, livePrice, 'USD/oz',
      macroMarketPolicy.sourceId, instant(live.atMs), projection.asOf, 'comparable', 'live'
    ))
    projectGoldReturns(reading, projection)
    return
  }
  projection.facts.push(fact(
    'macro', 'gold', MACRO_MARKET_FACT_METRICS.goldPrice, reading.level, 'USD/oz',
    macroMarketPolicy.sourceId, instant(reading.atMs), projection.asOf, 'comparable', 'collected'
  ))
  projectGoldReturns(reading, projection)
}

/**
 * Gold's window returns, from the series the snapshot read — never from the live tick.
 *
 * 实时那条腿只给价位：它不在这条序列里，拿它去减一根收盘价会算出一个不存在的收益率
 * （`projectGold` 上方的注释同一条理由）。窗口由快照自己算好，这里只投影真算出来的那几档。
 */
function projectGoldReturns(reading: MacroMarketSnapshotReading, projection: Projection): void {
  for (const window of goldReturnWindows) {
    const value = reading.returns[window]
    if (typeof value !== 'number' || !Number.isFinite(value)) continue
    projection.facts.push(fact(
      'macro', 'gold', MACRO_MARKET_FACT_METRICS.goldReturn(window), value, 'percent',
      macroMarketPolicy.sourceId, instant(reading.atMs), projection.asOf, 'comparable', 'collected'
    ))
  }
}

/** The snapshot as this projection may read it: its own clock is not ahead of the analysis clock. */
function readableView(
  snapshot: MacroMarketSnapshot | undefined,
  asOf: string
): Readonly<{ readings: readonly MacroMarketSnapshotReading[] }> | undefined {
  if (!snapshot || snapshot.state === 'unavailable') return undefined
  if (!Array.isArray(snapshot.readings)) return undefined
  /**
   * **分析边界（`asOf`）比的是每条读数自己的 `observedAt`，不是快照的读取时刻。**
   *
   * 2026-12-07 现场：这里原先写的是 `if (snapshot.asOf > asOf) return undefined`。`snapshot.asOf` 是
   * **读取那一刻**（`createMacroMarketSnapshotQuery` 用 `new Date(nowMs)`），而 `asOf` 是本次分析的
   * 边界——读取永远晚于边界，于是这条腿每份快照都被整份拒绝：全库 349 份冻结快照里
   * `dollar-index-*` 与 `gold-price-usd-oz` 一行都没有，读者看到的就是「共振判不了」。
   *
   * 正确语义是「asOf 之前**已经知道**的读数」：保留 `observedAt <= asOf` 的那一条，丢掉比边界新的
   * （不许拿未来的数），一条都不剩才写缺口。口径没有放宽：未来的读数仍然一律不用。
   */
  const asOfMs = Date.parse(asOf)
  if (!Number.isFinite(asOfMs)) return undefined
  // 快照本身读到了、只是没有读数：这是「读到了但空」（`empty`），与「读不到」是两件事，不在这里合并。
  if (snapshot.readings.length === 0) return { readings: [] }
  // 有读数，但全都比分析边界新：那一刻确实还没有，交给「读不到」那条路写缺口，不许拿未来的数。
  const readings = snapshot.readings.filter(reading => Number.isFinite(reading.atMs) && reading.atMs <= asOfMs)
  if (readings.length === 0) return undefined
  return { readings }
}

function instant(atMs: number): string | null {
  return Number.isFinite(atMs) ? new Date(atMs).toISOString() : null
}
