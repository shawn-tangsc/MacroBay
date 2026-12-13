import {
  crossAssetContractPolicy, crossAssetCurveStrideMs, crossAssetMethods, parseCrossAssetInput,
  type CrossAssetId, type CrossAssetMacroProxyId, type CrossAssetQueryInput, type CrossAssetRange,
  type CrossAssetRelativeStrengthCrossing
} from '../../../contracts/crossAssetObservationContracts'
import { analyzeCrossAssetHistory, crossAssetAnalyticsPolicy } from './crossAssetAnalytics'
import { crossAssetMacroCurvePolicy, crossAssetMacroCurves, type CrossAssetMacroCandidate } from './crossAssetMacroCurves'
import { macroMarketSnapshotPublicPolicy } from '../../../contracts/macro/macroMarketSnapshotContracts'
import type { ClosedBar, StoredSymbol } from './binanceCrossAssetClient'
import { crossAssetPolicy } from './crossAssetPolicy'
import { createUnjudgedReadingLog } from './marketStateUnjudgedLog'
import type { CrossAssetLegSessionOf } from './crossAssetLegSession'
import { resolveCrossAssetReading, type CrossAssetReadingLegValue } from './crossAssetReading'
import { crossAssetRowMarketState, type CrossAssetMarketState } from './crossAssetIndexSession'
import {
  crossAssetIndexHasLiveQuote, crossAssetIndexSymbol, selectCrossAssetIndexSource,
  type CrossAssetIndexFeedState, type CrossAssetIndexSource
} from './crossAssetIndexSource'
import {
  confirmedRelativeStrengthCrossings, latestCrossingsPerKind,
  type DroppedRelativeStrengthCrossing, type RelativeStrengthSeriesPoint
} from '../signals/marketStateRelativeStrength'
import { sharpMoveLegs, type SharpMoveLeg } from '../signals/marketStateSharpMove'

/**
 * 一条宏观腿（美元/黄金）怎么落成判读的输入（用户 2026-12-13 拍板 B 案）。
 *
 * 三种来源分得开：
 * - 没有读数 → `missing`（真缺，不是休市）；
 * - 有读数、场次说关着 → `closed`（用最后收盘参与，并带停在哪一刻）；
 * - 有读数、场次说开着或没有场次数据 → `available`。
 *
 * **只有场次数据能判休市**：拿「这条读数旧了几个小时」去猜，正是把「本该更新却没更新」和
 * 「本来就没有新成交」混成一个判据的错法。休市也**优先于偏旧**：这一格只出一句话。
 */
/**
 * 这条腿的序列多久没新点就算「真的停了」。
 *
 * **必须两头同时成立才叫休市**（Chief 2026-12-13 用真库纠正）：
 * 1. 场次说闭市（venue 口径）；
 * 2. 序列自己在采集节律内没有新点。
 *
 * 只按场次判会把**在更新**的腿判成休市——`dxy-synthetic` 周末每 15 分钟还在产点（现在就在动），
 * 而宏观线那张 24/5 场次表描述的是交易所成交。取三个节拍：漏一两拍是抖动，连漏三拍才叫停。
 */
export const MACRO_LEG_STALE_AFTER_MS = macroMarketSnapshotPublicPolicy.dollarIndexFreshnessMs * 3

/**
 * 停盘的**两个条件之一**：场次闭市 **且** 这条序列自己在采集节律内没有新点。
 *
 * 只看场次会把周末一直在产点的 `dxy-synthetic` 判成休市（把有数据洗成休市），
 * 只看「数据旧」又会把真有场次的腿判成停盘。两个都要。
 */
export function isMacroLegStopped(input: Readonly<{
  session: Readonly<{ state: 'open' } | { state: 'closed'; closedAt: string; reopensAt: string } | { state: 'unknown' }> | undefined
  lastPointAtMs: number | undefined
  nowMs: number
}>): boolean {
  if (input.session?.state !== 'closed') return false
  if (input.lastPointAtMs === undefined) return true
  return input.nowMs - input.lastPointAtMs > MACRO_LEG_STALE_AFTER_MS
}

export function macroLegReadingOf(
  point: Readonly<{ at?: string; returnPercent: number | null }> | undefined,
  session: Readonly<{ state: 'open' } | { state: 'closed'; closedAt: string; reopensAt: string } | { state: 'unknown' }> | undefined
): CrossAssetReadingLegValue {
  if (!point || point.returnPercent === null) return Object.freeze({ state: 'unavailable', reason: 'missing' })
  /**
   * 只有场次**明确说关着**才给 `closed`。`unknown`（查不到）与「没有场次数据」都退回旧行为：
   * 不许把 unknown 当 open（把休市洗成缺数据），也不许当 closed（把真断供洗成休市）。
   *
   * `atMs` 取**那一根收盘自己的时刻**（曲线点上的 `at`）：读者要看到「停在几点」，那是数据的
   * 事实；场次给的 `closedAt` 只是兜底（曲线点没带时刻时）。
   */
  if (session?.state === 'closed') {
    /**
     * `atMs` 用**这根收盘自己的时刻**（`point.at`）：读者问的正是「这个收盘值有多旧」。
     * 只有点没带时刻时才退回场次的收市时刻——不许把窗口末尾当成收盘时刻（那是前向填充的假象）。
     */
    return Object.freeze({ state: 'closed', returnPercent: point.returnPercent, atMs: point.at ?? session.closedAt })
  }
  return Object.freeze({ state: 'available', returnPercent: point.returnPercent })
}

type LiveQuote = { state: 'live' | 'stale'; price: string; tradedAtMs: number; receivedAtMs: number } | { state: 'missing' }
type Live = { state: 'disabled' | 'connecting' | 'live' | 'stale' | 'limited' | 'unavailable'; quotes: Record<CrossAssetId, LiveQuote>; priceDecimals?: Partial<Record<CrossAssetId, number>> }
type Analysis = ReturnType<typeof analyzeCrossAssetHistory>
type ClosePoint = Readonly<{ atMs: number; close: string; high?: string; low?: string }>
type Presence = Readonly<{ real: boolean; proxy: boolean }>
type Snapshot = {
  schemaVersion: 1; mode: 'current' | 'historical'; servedAt: string; asOf: string; range: CrossAssetRange
  analysisEnd: string; windowStart: string; historyCoverage: Analysis['historyCoverage']
  curves: Record<CrossAssetId, { at: string; returnPercent: number | null }[]>
  /** The window's travel and the close it is stated against; null when the window cannot answer. */
  extremes: Analysis['extremes']
  /** Written only when this build has a macro store to read, exactly as the wire contract says. */
  macroCurves?: Record<CrossAssetMacroProxyId, { at: string; returnPercent: number | null }[]>
  /** The cross-market reading (design 142), stated only in `current` mode and never for a past instant. */
  reading?: ReturnType<typeof resolveCrossAssetReading>
  closedReturns: Analysis['closedReturns']; correlations: Analysis['correlations']; relativeReturns: Analysis['relativeReturns']
  indexSource: CrossAssetIndexSource
  sourceState?: Live['state']; quotes?: Live['quotes']
  marketState?: Record<CrossAssetId, CrossAssetMarketState>
  /** 相对强弱换人（设计 01 §3 第 5 行）：只在 24 小时窗口产出，每对至多一枚。 */
  relativeStrengthCrossings?: readonly CrossAssetRelativeStrengthCrossing[]
  lastClosed?: Record<CrossAssetId, { at: string; close: string } | null>
  forming?: Record<CrossAssetId, { at: string; returnPercent: number } | null>
}
const assets = Object.keys(crossAssetPolicy.assets) as CrossAssetId[]
const iso = (value: number) => new Date(value).toISOString()

/**
 * How much history a snapshot needs, independent of the range the chart is showing.
 *
 * The featured 7d window needs its endpoint and the bar seven days before it, and the store admits a
 * bar only at or after `analysisEnd - 7d`. That span is wider than the product's own single-read cap
 * of `historyMaxPoints`, so it is read in contiguous slices — the alternative, reading only what the
 * selected range needs, is what made the 7d column permanently 无数据 on a 24h chart.
 *
 * The span carries a small margin at each end, because the store answers on **bar end** times:
 * `analysisEnd - interval` is the newest admitted close and `analysisEnd - 7d` is the oldest, and both
 * have to fall strictly inside a read rather than exactly on its edge.
 */
/**
 * How much history a read asks for: the longer of the longest printed window (the table's 7d column) and
 * this range's own window. The short ranges still need seven days so the 7d column beside them stays
 * answerable from one analysis.
 */
const historyIngestMs = (range: CrossAssetRange): number =>
  // 每个准入窗口都在热层内、都取精确同一时刻，所以不需要"锚点回看量"那一段（那是跨冷层窗口才要的，
  // 随 30d 一起删了）。
  (Math.max(crossAssetAnalyticsPolicy.intervals['7d'], crossAssetContractPolicy.coveragePoints[range]) + 4) * crossAssetPolicy.intervalMs

export function createCrossAssetSnapshotQuery(deps: {
  now: () => number
  store: { readonly revision: number; queryAt: (input: { symbol: ClosedBar['symbol']; fromMs: number; toMs: number; asOfMs: number }) => readonly ClosedBar[] }
  /**
   * The macro store's own series reader, for the dollar and gold lines.
   *
   * Optional: with no reader the snapshot carries no `macroCurves` at all and the panel draws the three
   * crypto lines, which keeps this query usable in tests and in any product that has not wired the macro
   * store into the cross-asset one.
   */
  macroSeries?: (seriesId: string, fromMs: number, toMs: number) => readonly { atMs: number; value: number }[]
  live: () => Live
  /** What the licensed index feed last managed to do. Absent means "no feed wired in this process". */
  indexFeed?: () => Readonly<{ state: CrossAssetIndexFeedState }>
  /**
   * 产品日志出口：相对强弱换人**等满上限仍确认不了**时记一行。
   *
   * 「翻回来」是正常噪声，不记；确认不了那条要留痕——那种情况读者看不到标记、手机也不响，
   * 事后只能靠这一行回答「那次为什么没报」。
   */
  log?: (event: string, fields?: Readonly<Record<string, unknown>>) => void
  /**
   * 这一腿的市场此刻开着还是关着（用户 2026-12-13 拍板 B 案）：**注入进来**，场次数据挂在
   * macro-calendar 的交易日表上。缺席＝没有场次数据，按「不知道」处理——不许拿数据新旧猜休市。
   */
  legSessionOf?: CrossAssetLegSessionOf
}) {
  /**
   * The cache is keyed by what the answer depends on: the store revision, the analysis instant, and
   * the leg that answers the index row. The leg is part of the key because a source that goes from
   * answering to unanswerable moves the row between two instruments without a single bar changing.
   */
  /**
   * 判读判不出来时记一行（Chief 2026-12-13）：同一拍桶最多一行、同一原因每 5 个节拍最多一行，
   * 原因一变立刻记。只记诊断，不参与判读。
   */
  const logUnjudgedReading = deps.log === undefined ? undefined : createUnjudgedReadingLog({ log: deps.log })
  const cache = new Map<CrossAssetRange, { revision: number; end: number; indexSource: CrossAssetIndexSource; presence: Presence; result: Analysis }>()
  /**
   * The stored closes over the whole ingested span. Read as contiguous, **non-overlapping** slices,
   * each strictly inside the store's single-read cap, because one read cannot reach from the
   * horizon's endpoint back to the bar that anchors its far end. A slice that overran the cap would
   * not degrade — the store throws and the whole snapshot turns unavailable — so the split is derived
   * from the cap rather than assumed to fit.
   */
  const readHistory = (fromMs: number, toMs: number, knowledgeMs: number): Record<string, ClosePoint[]> => {
    const span = toMs - fromMs
    // The cap is a **count** of bars, so it converts to milliseconds before it can bound a span.
    const capMs = crossAssetPolicy.historyMaxPoints * crossAssetPolicy.intervalMs
    const sliceCount = Math.ceil(span / capMs) + 1
    const evenSliceMs = Math.floor(span / sliceCount)
    const remainder = span - evenSliceMs * sliceCount
    const bounds: number[] = [fromMs]
    for (let index = 0; index < sliceCount; index++) {
      bounds.push((bounds[index] as number) + evenSliceMs + (index < remainder ? 1 : 0))
    }
    return Object.fromEntries(crossAssetPolicy.storedSymbols.map(symbol => [symbol,
      bounds.slice(0, -1).flatMap((start, index) => deps.store.queryAt({
        symbol: symbol as StoredSymbol, fromMs: start, toMs: bounds[index + 1] as number, asOfMs: knowledgeMs
      }) as readonly ClosedBar[]).map(bar => ({ atMs: bar.barEndMs, close: bar.close, high: bar.high, low: bar.low }))])) as Record<string, ClosePoint[]>
  }
  return {
    query(value: CrossAssetQueryInput): Snapshot {
      const now = deps.now()
      const parsed = parseCrossAssetInput(crossAssetMethods.query, value, now)
      if (!parsed || !('range' in parsed)) throw new Error('invalid-query')
      const input = parsed as CrossAssetQueryInput
      const mode = input.asOf ? 'historical' : 'current'
      const asOfMs = input.asOf ? Date.parse(input.asOf) : now
      /**
       * Which version of each bar the read admits: what was known at `asOf`, or the newest version.
       *
       * The window end stays `asOf` either way. `latest` only changes the version cutoff, and it exists
       * for readings of a past window (the calendar card's ±30 minutes): the bar that closes at +30 is
       * ingested by the next poll, so asking "what was known at +35" routinely loses the right end, and
       * a window backfilled after downtime is invisible in its entirety.
       */
      // `knowledgeAt` names the version cutoff on its own: the window still ends at `asOf`, but the
      // read admits what had arrived by that later instant. It exists for readings that must include
      // a poll landing shortly after their window end, without admitting the rest of the day.
      const knowledgeMs = input.knowledgeAt
        ? Date.parse(input.knowledgeAt)
        : input.knowledge === 'latest' ? now : asOfMs
      const end = Math.floor(asOfMs / crossAssetPolicy.intervalMs) * crossAssetPolicy.intervalMs
      const feedState: CrossAssetIndexFeedState = deps.indexFeed?.().state ?? 'pending'
      // The live runtime state is read once, and only for a current snapshot: a historical observation
      // is judged by the bars that were stored for it, not by today's connection. The proxy leg is the
      // row's default, so its own switch and health decide whether it answers.
      const live = mode === 'current' ? deps.live() : undefined
      const liveState = live?.state ?? 'live'
      const cached = mode === 'current' ? cache.get(input.range) : undefined
      const reusable = cached !== undefined && cached.revision === deps.store.revision && cached.end === end
      let presence: Presence = reusable ? cached!.presence : { real: false, proxy: false }
      let indexSource = selectCrossAssetIndexSource({ feedState, liveState, realAvailable: presence.real, proxyAvailable: presence.proxy })
      let result = reusable && cached!.indexSource === indexSource ? cached!.result : undefined
      if (!result) {
        // The read span is the horizon, not the selected range: every window the table prints — the
        // 7d one included — has to be answerable from one analysis, whatever the chart is showing.
        // The upper bound is one interval **past** `end`, because the store answers bars that end at
        // or below `min(toMs, asOf - interval)`: asking for exactly `end` would drop the newest
        // admitted close (`end - interval`) instead of including it.
        const fromMs = end - historyIngestMs(input.range)
        const toMs = end + crossAssetPolicy.intervalMs
        const histories = readHistory(fromMs, toMs, knowledgeMs)
        presence = {
          real: (histories[crossAssetPolicy.index.symbol] ?? []).length > 0,
          proxy: (histories[crossAssetPolicy.index.proxySymbol] ?? []).length > 0
        }
        indexSource = selectCrossAssetIndexSource({ feedState, liveState, realAvailable: presence.real, proxyAvailable: presence.proxy })
        const selected = crossAssetIndexSymbol(indexSource)
        // Cached facts remain historical; current freshness is overlaid below, never cached across time.
        result = analyzeCrossAssetHistory({
          history: {
            index: selected === undefined ? [] : histories[selected] ?? [],
            btc: histories[crossAssetPolicy.assets.btc] ?? [], eth: histories[crossAssetPolicy.assets.eth] ?? []
          },
          range: input.range, asOfMs, mode: 'historical'
        })
        if (mode === 'current') cache.set(input.range, { revision: deps.store.revision, end, indexSource, presence, result })
      }
      const analysis = result
      const snapshot: Snapshot = {
        schemaVersion: 1, mode, servedAt: iso(now), asOf: iso(asOfMs), range: input.range,
        analysisEnd: iso(analysis.analysisEndMs), windowStart: iso(analysis.windowStartMs),
        historyCoverage: analysis.historyCoverage,
        curves: Object.fromEntries(assets.map(asset => [asset, analysis.curves[asset].map(point => ({ at: iso(point.atMs), returnPercent: point.returnPercent }))])) as Snapshot['curves'],
        closedReturns: analysis.closedReturns, correlations: analysis.correlations, relativeReturns: analysis.relativeReturns,
        // The window's travel, with the close it is stated against: the document's amplitude is a
        // subtraction of two numbers that must share one anchor, and the anchor is read here, once.
        extremes: Object.fromEntries(assets.map(asset => [asset, analysis.extremes[asset]])) as Snapshot['extremes'],
        indexSource
      }
      /**
       * The macro lines, read on every query rather than cached with the analysis: they come from another
       * store on another cadence, so the cross-asset cache's revision says nothing about them. The read
       * starts before the window on purpose — the anchor is the last close *at or before* the window
       * start, which on a Sunday is Friday's.
       */
      if (deps.macroSeries) {
        const readSeries = deps.macroSeries
        const macroFromMs = analysis.windowStartMs - crossAssetMacroCurvePolicy.anchorLookbackMs
        const candidates = (proxy: CrossAssetMacroProxyId): CrossAssetMacroCandidate[] =>
          crossAssetMacroCurvePolicy.proxies[proxy].map(seriesId => Object.freeze({
            seriesId, points: readSeries(seriesId, macroFromMs, analysis.analysisEndMs)
          }))
        const curves = crossAssetMacroCurves({
          candidates: { dxy: candidates('dxy'), gold: candidates('gold') },
          windowStartMs: analysis.windowStartMs,
          count: crossAssetContractPolicy.points[input.range],
          strideMs: crossAssetCurveStrideMs(input.range)
        })
        const wire = (points: readonly { atMs: number; returnPercent: number | null }[]) =>
          points.map(point => ({ at: iso(point.atMs), returnPercent: point.returnPercent }))
        snapshot.macroCurves = { dxy: wire(curves.dxy), gold: wire(curves.gold) }
      }
      const safeCopy = structuredClone(snapshot)
      // The last bar each row actually closed on, written in **both** modes. It used to be a current-mode
      // fact only, and that is what left a historical reader with a level nobody could read: the daily
      // brief always asks with a cutoff, so it is always historical, and its row had no `at`/`close` to
      // print. `null` per asset means that market closed nothing at or before the window end — stated,
      // never filled in from the curve's last point, which is a return rather than a price.
      safeCopy.lastClosed = Object.fromEntries(assets.map(asset => {
        const latest = analysis.latestClosed[asset]
        return [asset, latest === null ? null : { at: iso(latest.atMs), close: latest.close }]
      })) as Snapshot['lastClosed']
      // `live` is read exactly once per query and only in current mode; the condition narrows it.
      if (mode === 'current' && live) {
        // The session of each row is stated, never inferred from a missing bar: the Nasdaq 100 row is
        // shut outside the US cash session while its feed is perfectly healthy, and the crypto rows
        // trade around the clock. What the row has to show in either case is its last closed bar.
        safeCopy.marketState = Object.fromEntries(assets.map(asset => [asset,
          crossAssetRowMarketState(asset, indexSource, asOfMs, analysis.latestClosed[asset] !== null)])) as Snapshot['marketState']
        if (now - end > crossAssetAnalyticsPolicy.missingGraceMs) {
          const missing = (asset: CrossAssetId) => !analysis.latestClosedPresent[asset]
          for (const asset of assets.filter(missing)) {
            for (const metric of Object.values(safeCopy.closedReturns[asset])) if (metric.state === 'unavailable') metric.reason = 'stale'
          }
          for (const [key, pair] of [['indexBtc', ['index', 'btc']], ['indexEth', ['index', 'eth']]] as const) {
            const metric = safeCopy.correlations[key]
            if (pair.some(missing) && metric.state === 'unavailable') metric.reason = 'stale'
          }
          for (const [key, pair] of [['btcMinusIndex', ['btc', 'index']], ['ethMinusBtc', ['eth', 'btc']]] as const) {
            const metric = safeCopy.relativeReturns[key]
            if (pair.some(missing) && metric.state === 'unavailable') metric.reason = 'stale'
          }
        }
        safeCopy.sourceState = live.state
        safeCopy.quotes = Object.fromEntries(assets.map(asset => {
          // Only the tokenised proxy trades continuously. While the real index answers the row there is
          // no live tick for it, and printing the proxy's price beside the index's value would put two
          // instruments in one cell.
          if (asset === crossAssetPolicy.index.row && !crossAssetIndexHasLiveQuote(indexSource)) return [asset, { state: 'missing' as const }]
          const quote = live.quotes[asset]
          const precision = live.priceDecimals?.[asset]
          if (quote.state !== 'missing' && (!crossAssetPolicy.decimalPattern.test(quote.price) || quote.price.length > crossAssetPolicy.decimalMaxLength ||
            !Number.isFinite(Number(quote.price)) || Number(quote.price) <= 0 ||
            ![quote.tradedAtMs, quote.receivedAtMs].every(value => Number.isSafeInteger(value) && value >= 0))) throw new Error('snapshot-unavailable')
          return [asset, quote.state === 'missing' ? { state: 'missing' as const } : {
            state: quote.state, price: Number.isSafeInteger(precision) && precision! >= 0 && precision! <= crossAssetPolicy.decimalMaxLength ? Number(quote.price).toFixed(precision) : quote.price,
            tradedAtMs: quote.tradedAtMs, receivedAtMs: quote.receivedAtMs
          }]
        })) as Live['quotes']
        const fresh = (asset: CrossAssetId) => {
          const quote = safeCopy.quotes![asset]
          return live.state === 'live' && quote.state === 'live' &&
            [quote.tradedAtMs, quote.receivedAtMs].every(at => at <= now + crossAssetPolicy.stream.futureToleranceMs &&
              Math.max(0, now - at) <= crossAssetPolicy.stream.freshnessMs)
        }
        safeCopy.forming = Object.fromEntries(assets.map(asset => {
          const quote = safeCopy.quotes![asset]
          const anchor = analysis.anchorPrices[asset]
          if (input.range === '7d' || !fresh(asset) || quote.state === 'missing' || !anchor ||
            !analysis.latestClosedPresent[asset] || quote.tradedAtMs <= end || quote.tradedAtMs > now) return [asset, null]
          const returnPercent = crossAssetAnalyticsPolicy.percentFactor * (Number(quote.price) / anchor - 1)
          return [asset, Number.isFinite(returnPercent) ? { at: iso(quote.tradedAtMs), returnPercent } : null]
        })) as Snapshot['forming']
        /**
         * The cross-market reading (design 142).
         *
         * Computed last, on purpose: it reads the legs exactly as the panel will show them, `stale` overlays
         * included, so a leg the reader sees as stale cannot be judged as if it had moved.
         *
         * Only in `current` mode. A historical snapshot answers "what did the chart look like at T", and the
         * reading is a statement about *now*; stating one for a past instant from curves that may not have
         * been complete then would be inventing history. The field is optional, so its absence is legal.
         *
         * The four legs come from the two places the chart already draws from: the closed 24h returns for
         * the index and BTC, and the macro curves' own last point for the dollar and gold (a hole there is
         * a missing leg, not a flat one). The correlation is the 24h·5m one and travels with its horizon.
         */
        const legValue = (asset: 'index' | 'btc'): CrossAssetReadingLegValue => {
          const metric = safeCopy.closedReturns[asset]['24h']
          // 这三条行情腿不接场次（加密 24/7、纳指代理按它的行状态说），所以这里的 metric 仍是
          // 两态。三态只出现在宏观两条腿上——见下面的 `macroLegReadingOf`。
          return metric.state === 'available' ? { state: 'available', returnPercent: metric.value } : { state: 'unavailable', reason: metric.reason }
        }
        /**
         * 这条腿自己的宏观序列里，最后一个 ≤ `cutoffMs` 的点（不是窗口曲线：窗口会把它挡在外面）。
         * 前后各多读一天，因为 24h 锚点也在这条序列上。
         */
        const lastSeriesPointAtOrBefore = (proxy: 'dxy' | 'gold', cutoffMs: number): Readonly<{ atMs: number; value: number }> | undefined => {
          if (!deps.macroSeries) return undefined
          let best: Readonly<{ atMs: number; value: number }> | undefined
          for (const seriesId of crossAssetMacroCurvePolicy.proxies[proxy]) {
            for (const point of deps.macroSeries(seriesId, cutoffMs - 2 * 86_400_000, cutoffMs)) {
              if (point.atMs <= cutoffMs && (best === undefined || point.atMs > best.atMs)) best = point
            }
          }
          return best
        }
        const macroLeg = (proxy: 'dxy' | 'gold'): CrossAssetReadingLegValue => {
          const curve = safeCopy.macroCurves?.[proxy]
          const session = deps.legSessionOf?.(proxy, end)
          /**
           * 停盘要两头同时成立：场次闭市 **且** 这条序列自己确实没新点。只看场次会把周末一直在产点的
           * `dxy-synthetic` 判成休市——那是反向错误（把有数据洗成休市），和把断供洗成休市一样坏。
           */
          if (session?.state === 'closed') {
            const last = lastSeriesPointAtOrBefore(proxy, end)
            if (isMacroLegStopped({ session, lastPointAtMs: last?.atMs, nowMs: end }) && last !== undefined) {
              // 真停了：用它自己的 24h 锚点算收益（不读窗口曲线、不前向填充）。
              const anchor = lastSeriesPointAtOrBefore(proxy, last.atMs - 86_400_000)
              const returnPercent = anchor === undefined || anchor.value === 0 ? null : ((last.value / anchor.value) - 1) * 100
              return macroLegReadingOf(
                returnPercent === null ? undefined : { at: new Date(last.atMs).toISOString(), returnPercent },
                session
              )
            }
            // 场次闭市但序列仍在产点 → 按可用处理（今天的 dxy 就是这种），不判休市。
          }
          /**
           * 休市时取**最后一个有值的收盘点**，不是曲线的最后一个槽：窗口网格会把停盘之后的时间槽
           * 全填成 null（周五收盘后一直到此刻），取 `.at(-1)` 拿到的必然是空点——这正是「周末一直
           * 判不出」的直接原因。开市或场次未知时仍取最后一个点，行为与今天一致。
           */
          const point = session?.state === 'closed'
            ? curve?.filter(entry => entry.returnPercent !== null).at(-1)
            : curve?.at(-1)
          return macroLegReadingOf(point, session)
        }
        const asNumber = (metric: (typeof safeCopy.relativeReturns)['btcMinusIndex']): number | null =>
          metric.state === 'available' ? metric.value : null
        const correlation = safeCopy.correlations.indexBtc
        safeCopy.reading = resolveCrossAssetReading({
          window: input.range,
          legs: { dxy: macroLeg('dxy'), gold: macroLeg('gold'), index: legValue('index'), btc: legValue('btc') },
          correlation: correlation.state === 'available'
            ? { state: 'available', value: correlation.value, sampleCount: correlation.sampleCount, expectedCount: correlation.expectedCount }
            : { state: 'unavailable', reason: correlation.reason },
          relativeReturns: { btcMinusIndex: asNumber(safeCopy.relativeReturns.btcMinusIndex), ethMinusBtc: asNumber(safeCopy.relativeReturns.ethMinusBtc) },
          // The tokenised index is the product's own default leg, so it is said rather than refused; the
          // row already carries the 代理 tag, and a sentence that read the proxy silently would not.
          notices: indexSource === 'proxy' ? ['index-proxy'] : []
        })
        // 判不出来时留一行「为什么」：缺哪条腿 / 停更 / 凑不成组合，带拍桶，走产品日志出口。
        logUnjudgedReading?.(safeCopy.reading, end)
      }
      /**
       * 相对强弱换人：**只在 24 小时窗口产出**。
       *
       * 1H/7D 没有同一条归一基线，带上它们的「换人」就是拿别的窗口的数冒充这一窗的事实。逐格按曲线
       * 自己的 5 分钟网格比（判据那一个 `stepMs` 参数，不复制第二份判法），每对只留最近一次——96 格
       * 全画会在 700px 的图上叠成一片，并且盖住曲线。
       */
      if (input.range === '24h') {
        const crossings = relativeStrengthCrossingsOf(safeCopy, dropped => {
          // 只记两种：确认拍差值缩到门槛以下（擦边）、等满上限仍确认不了。翻回来是正常噪声，不记。
          if (dropped.reason === 'reverted') return
          deps.log?.('MI_RELATIVE_STRENGTH_CROSSING_DROPPED', { a: dropped.a, b: dropped.b, at: dropped.at, reason: dropped.reason })
        })
        if (crossings.length > 0) safeCopy.relativeStrengthCrossings = crossings
      }
      return safeCopy
    }
  }
}

/**
 * 从这一份快照的曲线与宏曲线里逐格判交叉，按「每对最近一次」收敛成要上图的记录。
 *
 * 只在两条腿**同一格都有读数**时比：缺一条就不参与排序（不拿前值借位），比不了就不报。记录里**不带**
 * 两条腿的收益——标记的 y 要用渲染层正在画的那组序列算交点，带一份就等于允许标记浮在曲线之外。
 *
 * 判据本身在 `confirmedRelativeStrengthCrossings`：最小差值（0.10 个百分点）与两拍确认都在那一处，
 * **图上的标记与手机上的通知读同一份结果**——这里只负责把快照的曲线摊成序列。
 */
function relativeStrengthCrossingsOf(
  snapshot: Snapshot,
  onDropped?: (dropped: DroppedRelativeStrengthCrossing) => void
): readonly CrossAssetRelativeStrengthCrossing[] {
  // 行 id 是 `index`，不是它的符号名（`crossAssetPolicy.assets.index` 给的是 `USTEC`）：拿后者查会是空的。
  const grid = (snapshot.curves[crossAssetPolicy.index.row] ?? []).map(point => point.at)
  if (grid.length < 2) return Object.freeze([])
  const series = new Map<string, Map<string, number | null>>()
  const remember = (leg: string, curve: readonly { at: string; returnPercent: number | null }[] | undefined): void => {
    if (curve === undefined) return
    series.set(leg, new Map(curve.map(point => [point.at, point.returnPercent])))
  }
  for (const asset of Object.keys(crossAssetPolicy.assets) as CrossAssetId[]) remember(asset, snapshot.curves[asset])
  // 美元与黄金来自另一张表（宏曲线），与三条加密腿同一张网格。
  remember('dxy', snapshot.macroCurves?.dxy)
  remember('gold', snapshot.macroCurves?.gold)

  const points: RelativeStrengthSeriesPoint[] = grid.map(at => {
    const returns: Partial<Record<SharpMoveLeg, number>> = {}
    for (const leg of sharpMoveLegs) {
      const value = series.get(leg)?.get(at)
      if (typeof value === 'number') returns[leg] = value
    }
    return Object.freeze({ at, returns: Object.freeze(returns) })
  })

  const { crossings, dropped } = confirmedRelativeStrengthCrossings({ points, stepMs: crossAssetPolicy.intervalMs })
  for (const entry of dropped) onDropped?.(entry)
  return Object.freeze(latestCrossingsPerKind(crossings).map(crossing => Object.freeze({
    a: crossing.a,
    b: crossing.b,
    reason: crossing.reason,
    previousAhead: crossing.previousAhead,
    currentAhead: crossing.currentAhead,
    observedAt: crossing.observedAt,
    dedupeKey: crossing.dedupeKey
  })))
}
