import {
  MARKET_ANALYSIS_CONTEXT_CAVEATS,
  MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT,
  MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT,
  type AgentFact,
  type AnalysisDomain
} from '../../../contracts/marketAnalysisContracts'
import {
  crossAssetCurveStrideMs,
  type CrossAssetRange,
  type CrossAssetSnapshot
} from '../../../contracts/crossAssetObservationContracts'
import { crossAssetAnalysisWindowPolicy } from '../cross-asset/crossAssetAnalysisWindows'
import { observation, type MarketAnalysisDomainObservation } from './domainObservationMerge'
import { fact } from './marketAnalysisContextProjection'

/**
 * 跨资产快照 → 价格与相对收益事实。
 *
 * 从 `marketAnalysisContextProjection` 抽出来（体积门禁）：那个文件已经到 500 行上限，而「网格不合
 * 契约的价格事实不产出」这一步只加了几行就顶破。判据与否一处未改，只是搬了家。
 */
/**
 * Projects the cross-asset snapshots into price and relative-return facts.
 *
 * The analysis used to run with no price evidence at all: `cross-asset` sat in `missingDomains` on
 * every snapshot, so the conclusion could only infer a market reaction from ETF flows and funding,
 * and the verifier had no observation to check a prediction against.
 *
 * Windows come from `crossAssetAnalysisWindowPolicy`, the same policy the verifier reads, so the
 * horizon the model is shown and the horizon the verifier checks cannot drift apart. A snapshot
 * whose coverage is incomplete contributes `not-comparable` facts rather than numbers nobody can
 * compare; an absent map leaves the domain `not-comparable`, which is what the conclusion already
 * knows how to explain (`safeProject` handles a throw, `undefined` is resolved here).
 */
export function projectCrossAsset(
  snapshots: ReadonlyMap<CrossAssetRange, CrossAssetSnapshot>,
  asOf: string,
  facts: AgentFact[],
  caveats: Set<string>,
  observations: Partial<Record<AnalysisDomain, MarketAnalysisDomainObservation>>
): void {
  const sourceId = MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT.sourceId
  const usable = [...snapshots.entries()].filter(([, snapshot]) => snapshot.mode === 'historical' && snapshot.asOf <= asOf && snapshot.analysisEnd <= asOf)
  if (usable.length === 0) {
    observations['cross-asset'] = observation('not-comparable', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable])
    caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable)
    return
  }
  const byRange = new Map(usable)
  const assetKey = (asset: 'BTC' | 'ETH') => asset === 'BTC' ? 'btc' : 'eth'
  for (const asset of ['BTC', 'ETH'] as const) {
    for (const window of crossAssetAnalysisWindowPolicy.priceReturns) {
      const snapshot = byRange.get(window.range)
      if (!snapshot) continue
      // 网格对不上就不产出价格事实：点数与时长不再是一回事（见 `curveCadenceMatches`）。
      if (!curveCadenceMatches(snapshot, assetKey(asset))) continue
      const reading = window.kind === 'closed-return'
        ? closedReturn(snapshot, assetKey(asset))
        : curveReturn(snapshot, assetKey(asset), window.lookbackPoints)
      if (reading === undefined) continue
      const comparable = completeCoverage(snapshot, assetKey(asset))
      // The window belongs to the metric name: a fact carries no free-text label, so "价格收益 +0.4%"
      // without one left the model unable to tell 15 minutes from three days — it said so.
      facts.push(fact('cross-asset', asset, `price-return-${window.horizon}`, reading.value, 'percent', sourceId, reading.observedAt, asOf,
        comparable ? 'comparable' : 'not-comparable', `${window.range}-${window.horizon}`))
      if (!comparable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable)
    }
  }
  /**
   * The Nasdaq 100 row, read from the leg that answered it.
   *
   * The fact names `USTEC` when the licensed index answered and `QQQUSDT` when the tokenised proxy
   * did, and the leg's own limitation rides with it: a cash index cannot explain a move made while its
   * market was shut, and a tokenised perpetual is not the index. Both are stated, so no conclusion has
   * to guess which instrument it is reading.
   *
   * Only the published close is read, exactly as before: a gappy 24/7 curve and a session-bound curve
   * are not the same shape, and subtracting one from the other would invent a return.
   */
  for (const window of crossAssetAnalysisWindowPolicy.priceReturns) {
    if (window.kind !== 'closed-return') continue
    const snapshot = byRange.get(window.range)
    if (!snapshot) continue
    // 同一条网格判据：真实纳指那种十五分钟一根的来源，不产出「24 小时价格收益」（0/289 那条）。
    if (!curveCadenceMatches(snapshot, 'index')) continue
    const instrument = crossAssetIndexInstrument(snapshot)
    if (!instrument) continue
    const reading = closedReturn(snapshot, 'index')
    if (reading === undefined) continue
    const comparable = completeCoverage(snapshot, 'index')
    facts.push(fact('cross-asset', instrument.symbol, `price-return-${window.horizon}`, reading.value, 'percent', instrument.sourceId,
      reading.observedAt, asOf, comparable ? 'comparable' : 'not-comparable', `${window.range}-${window.horizon}`))
    if (!comparable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable)
    caveats.add(instrument.limitation)
  }
  /**
   * 纳指代理的曲线窗口（2026-12-14 真机 `mi-ar-3dede523`）：周档只拿到「QQQUSDT 24 小时 -0.18%」，
   * 于是「过去三天」判不出环境。曲线回看只在**代币化代理**上做：它 24/7 连续成交、网格与契约一致，
   * 72 个点就是 3 天；真实的 USTEC 是场次曲线（十五分钟一根、收盘就断），同样的点数在它身上是
   * 另一段时间，本函数上方那条判据已经把它挡住。所以：真指数只读已发布的收盘（上面那段），
   * 代理另外补曲线窗口——两段互不覆盖，24 小时仍只出现一次。
   */
  for (const window of crossAssetAnalysisWindowPolicy.priceReturns) {
    if (window.kind !== 'curve') continue
    const snapshot = byRange.get(window.range)
    if (!snapshot || snapshot.indexSource !== 'proxy') continue
    if (!curveCadenceMatches(snapshot, 'index')) continue
    const instrument = crossAssetIndexInstrument(snapshot)
    if (!instrument) continue
    const reading = curveReturn(snapshot, 'index', window.lookbackPoints)
    if (reading === undefined) continue
    const comparable = completeCoverage(snapshot, 'index')
    facts.push(fact('cross-asset', instrument.symbol, `price-return-${window.horizon}`, reading.value, 'percent', instrument.sourceId,
      reading.observedAt, asOf, comparable ? 'comparable' : 'not-comparable', `${window.range}-${window.horizon}`))
    if (!comparable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable)
    caveats.add(instrument.limitation)
  }
  const relative = crossAssetAnalysisWindowPolicy.relativeReturn
  const relativeSnapshot = byRange.get(relative.range)
  const btc = relativeSnapshot ? curveReturn(relativeSnapshot, 'btc', relative.lookbackPoints) : undefined
  const eth = relativeSnapshot ? curveReturn(relativeSnapshot, 'eth', relative.lookbackPoints) : undefined
  if (relativeSnapshot && btc !== undefined && eth !== undefined) {
    // Exactly the verifier's arithmetic: BTC's window return minus ETH's, so a prediction written
    // against this fact is checkable by the same yardstick.
    const comparable = completeCoverage(relativeSnapshot, 'btc') && completeCoverage(relativeSnapshot, 'eth')
    facts.push(fact('cross-asset', 'btc-vs-eth', `relative-return-${relative.horizon}`, btc.value - eth.value, 'percent', sourceId, btc.observedAt, asOf,
      comparable ? 'comparable' : 'not-comparable', `${relative.range}-${relative.horizon}`))
    if (!comparable) caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.notComparable)
  }
  observations['cross-asset'] = facts.some(entry => entry.domain === 'cross-asset')
    ? observation('available', 'fresh', facts.filter(entry => entry.domain === 'cross-asset').length, 0, [])
    : observation('empty', 'missing', 0, 0, [MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty])
  if (observations['cross-asset']?.queryState === 'empty') caveats.add(MARKET_ANALYSIS_CONTEXT_CAVEATS.queryEmpty)
}

type CrossAssetKey = 'index' | 'btc' | 'eth'

/** The instrument that answered the Nasdaq 100 row, or `undefined` when neither leg had a reading. */
function crossAssetIndexInstrument(snapshot: CrossAssetSnapshot): Readonly<{ symbol: string; sourceId: string; limitation: string }> | undefined {
  if (snapshot.indexSource === 'real') {
    return Object.freeze({
      symbol: MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT.symbol,
      sourceId: MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT.sourceId,
      limitation: MARKET_ANALYSIS_CROSS_ASSET_REAL_INSTRUMENT.limitation
    })
  }
  if (snapshot.indexSource === 'proxy') {
    return Object.freeze({
      symbol: MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT.symbol,
      sourceId: MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT.sourceId,
      limitation: MARKET_ANALYSIS_CROSS_ASSET_INSTRUMENT.limitation
    })
  }
  return undefined
}

/**
 * 曲线窗口收益：从**最后一个有值的点**往回数 `lookbackPoints`，不是从网格末点。
 *
 * 2026-12-14 真机（`mi-ar-e7f66ac6`，22:55 那份）：分析边界 14:55:16，而采集节拍滞后到 14:56:36
 * 才写入 14:50 那根（收于 14:55）——于是快照网格末点 14:55 的 `returnPercent` 是 null（那一刻确实
 * 还没有那根收盘），`curve.at(-1)` 取到空点，15m/2h/8h/3d 与相对强弱**全部**算不出，只剩已存收盘
 * 收益那条路（它自己会回退到最近一根）。同一次快照里三个标的都只剩 `price-return-24h` 就是它。
 *
 * 回退口径与 `closedReturn` 一致（Chief 2026-11-11：数稍微旧一点，不是数没了）：末端取最后有值的
 * 那一根，起点与它相隔 `lookbackPoints` 个网格点——窗口长度不变，只是整体挪到最后一次收盘。
 * 事实的观测时刻随之改成那一根的时刻，读者看得出这个数截至哪一根。
 */
function curveReturn(
  snapshot: CrossAssetSnapshot,
  asset: CrossAssetKey,
  lookbackPoints: number
): Readonly<{ value: number; observedAt: string }> | undefined {
  const curve = snapshot.curves[asset]
  if (!curve || curve.length === 0) return undefined
  let endIndex = -1
  for (let index = curve.length - 1; index >= 0; index -= 1) {
    const point = curve[index]?.returnPercent
    if (typeof point === 'number' && Number.isFinite(point)) { endIndex = index; break }
  }
  if (endIndex < lookbackPoints) return undefined
  const end = curve[endIndex]!
  const start = curve[endIndex - lookbackPoints]?.returnPercent
  if (typeof end.returnPercent !== 'number' || !Number.isFinite(end.returnPercent)) return undefined
  if (typeof start !== 'number' || !Number.isFinite(start)) return undefined
  return Object.freeze({ value: end.returnPercent - start, observedAt: end.at })
}

function closedReturn(snapshot: CrossAssetSnapshot, asset: CrossAssetKey): Readonly<{ value: number; observedAt: string }> | undefined {
  const metric = snapshot.closedReturns[asset][crossAssetAnalysisWindowPolicy.closedReturnMetric]
  return metric.state === 'available' && Number.isFinite(metric.value)
    ? Object.freeze({ value: metric.value, observedAt: snapshot.analysisEnd })
    : undefined
}

/** A number nobody can compare is worse than no number: partial history is not evidence. */
function completeCoverage(snapshot: CrossAssetSnapshot, asset: CrossAssetKey): boolean {
  return snapshot.historyCoverage[asset]?.complete === true
}

/**
 * 这条曲线的网格步长是不是契约网格（1h/24h 五分钟一根、7d 每小时一根，`crossAssetCurveStrideMs`）。
 *
 * 曲线收益的回看是**点数**：2 小时窗口取 24 个点，只有在这条曲线就是五分钟一根时，24 个点才等于
 * 2 小时。真实纳指 USTEC 只有十五分钟一根——它的 24h 窗口按五分钟网格数永远是 0/289，而它「2 小时」
 * 的 24 个点在它身上是 6 小时：那不是 2 小时收益，是一根冒名的读数。准入拆开可比性之后这类读数会变得
 * 可引用，读者会把 6 小时的位移当成 2 小时的位移，所以这种来源的曲线收益**不产出**（2026-11-30 裁定）。
 *
 * 取间隔的**中位数**：采集有缺口时个别间隔会很长，用平均步长会把一个正常来源判成不合规。
 */
function curveCadenceMatches(snapshot: CrossAssetSnapshot, asset: CrossAssetKey): boolean {
  const curve = snapshot.curves[asset]
  if (!curve || curve.length < 2) return false
  const spacings: number[] = []
  for (let index = 1; index < curve.length; index += 1) {
    const gap = Date.parse(curve[index]!.at) - Date.parse(curve[index - 1]!.at)
    if (Number.isFinite(gap) && gap > 0) spacings.push(gap)
  }
  if (spacings.length === 0) return false
  spacings.sort((left, right) => left - right)
  const median = spacings[Math.floor(spacings.length / 2)]!
  const stride = crossAssetCurveStrideMs(snapshot.range)
  // 抖动容忍（时钟、偶发迟到）20% 以内算同一条网格；十五分钟一根是契约网格的 3 倍，一眼分得开。
  return Math.abs(median - stride) <= stride * 0.2
}
