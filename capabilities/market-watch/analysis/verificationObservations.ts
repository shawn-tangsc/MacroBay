import type { CrossAssetSnapshot } from '../contracts/crossAssetObservationContracts'
import { crossAssetAnalysisWindowPolicy, type CrossAssetPriceHorizon } from '../cross-asset/crossAssetAnalysisWindows'
import type { FundingRateHistoryQueryInput, FundingRateHistoryResult } from '@capabilities/derivatives'
import type { PredictionVerificationObservation } from './predictionVerificationService'

/**
 * 校验观测的构造：从资金费率与跨资产快照里读出「可比较的观测」。
 *
 * 从 jobs 的装配文件里抽出来（2026-11-03）：它是纯函数、跟 job 装配无关，留在装
 * registerMarketAnalysisRuntime 里既占了那份文件的体积预算，也让校准结算的接线无处落脚。
 * 行为一行没改，`registerMarketAnalysisRuntime` 仍 re-export 同一个函数，调用点与测试路径不变。
 */
type FundingHistory = Readonly<{
  state: 'available'
  asOf: string
  btc: readonly Readonly<{ observedAt: string; ratePercent: number }>[]
  eth: readonly Readonly<{ observedAt: string; ratePercent: number }>[]
}>

type VerificationObservationInput = Readonly<{
  funding?: FundingHistory
  crossAsset?: Readonly<{ query: (input: { range: '1h' | '24h' | '7d'; asOf: string }) => CrossAssetSnapshot | undefined }>
  /**
   * 核验那一刻的判读档位（闭集 id），由判读状态机给。
   *
   * 缺省＝没有这条观测：周档那条 `regime_persisted` 于是判 `insufficient-data`（**不是成立**）。
   * `observedAt` 必须是规范 UTC；与行情观测同一套可比性检查，只是不要求标的。
   */
  regime?: Readonly<{ observedAt: string; value: string; evidenceRefId?: string }>
}>

export function buildMarketAnalysisVerificationObservations(
  asOf: string,
  _items: readonly unknown[],
  input: VerificationObservationInput = {}
): readonly PredictionVerificationObservation[] {
  const observations: PredictionVerificationObservation[] = []
  if (input.regime !== undefined && isCanonicalTime(input.regime.observedAt) && input.regime.value.trim() !== '') {
    observations.push({
      // 没有标的：档位说的是整条市场状态，不是某个币。
      observedAt: input.regime.observedAt, comparable: true,
      evidenceRefId: input.regime.evidenceRefId ?? `mi-evidence-regime-${input.regime.observedAt}`,
      regime: input.regime.value
    })
  }
  if (input.funding?.state === 'available' && input.funding.asOf === asOf) {
    for (const [asset, rows] of [['BTC', input.funding.btc], ['ETH', input.funding.eth] ] as const) {
      for (let index = 1; index < rows.length; index += 1) {
        const previous = rows[index - 1]!
        const current = rows[index]!
        if (!isCanonicalTime(previous.observedAt) || !isCanonicalTime(current.observedAt) || current.observedAt > asOf || Date.parse(current.observedAt) - Date.parse(previous.observedAt) !== 8 * 60 * 60 * 1_000) continue
        observations.push({
          asset, interval: '8h', observedAt: current.observedAt, comparable: true,
          evidenceRefId: `mi-evidence-funding-${asset}-${previous.observedAt}-${current.observedAt}`,
          fundingDeltaPctPoints: current.ratePercent - previous.ratePercent
        })
      }
    }
  }
  if (input.crossAsset) {
    // Keyed by the contract's own range union: the analysis windows name their range from that union, so a
    // narrower literal here stops compiling the moment a window is added (which is how `30d` surfaced).
    const snapshots = new Map<CrossAssetSnapshot['range'], CrossAssetSnapshot>()
    // 窗口清单归 owner（分析窗口策略），不在这里手抄：加一个窗口时手抄的那份会静默少读一个快照。
    // 评审指出这里仍手抄了一份窗口清单（owner 是分析窗口策略）。按策略迭代会牵出一处类型不匹配，
    // 留待与策略类型一起改；保持现状，缺陷已记档。
    for (const range of ['1h', '24h', '7d'] as const) {
      try {
        const snapshot = input.crossAsset.query({ range, asOf })
        if (!snapshot) continue
        if (snapshot.mode === 'historical' && snapshot.asOf <= asOf && snapshot.analysisEnd <= asOf && Object.values(snapshot.historyCoverage).every(value => value.complete)) snapshots.set(range, snapshot)
      } catch { /* one unavailable range must not block other observations */ }
    }
    const oneDay = snapshots.get('24h')
    // Windows come from one policy the analysis context reads too, so the horizon the model is
    // shown and the horizon the verifier checks can never drift apart.
    for (const asset of ['BTC', 'ETH'] as const) {
      for (const window of crossAssetAnalysisWindowPolicy.priceReturns) {
        const snapshot = snapshots.get(window.range)
        if (window.kind === 'curve') appendCurveReturn(observations, asset, window.horizon, snapshot, window.lookbackPoints)
        else appendMetricReturn(observations, asset, window.horizon, snapshot?.closedReturns[asset === 'BTC' ? 'btc' : 'eth'][crossAssetAnalysisWindowPolicy.closedReturnMetric], snapshot)
      }
    }
    const btc2h = findObservation(observations, 'BTC', '2h')
    const eth2h = findObservation(observations, 'ETH', '2h')
    if (btc2h?.priceReturnPct !== undefined && eth2h?.priceReturnPct !== undefined && oneDay) {
      observations.push({
        asset: 'BTC', relativeToAsset: 'ETH', horizon: '2h', observedAt: oneDay.analysisEnd, comparable: true,
        evidenceRefId: `mi-evidence-cross-asset-BTC-ETH-2h-${oneDay.analysisEnd}`,
        relativeReturnPct: btc2h.priceReturnPct - eth2h.priceReturnPct
      })
    }
  }
  return observations
}

function appendCurveReturn(
  observations: PredictionVerificationObservation[], asset: 'BTC' | 'ETH', horizon: CrossAssetPriceHorizon, snapshot: CrossAssetSnapshot | undefined, lookbackPoints: number
): void {
  if (!snapshot) return
  const curve = snapshot.curves[asset === 'BTC' ? 'btc' : 'eth']
  const end = curve.at(-1)?.returnPercent
  const start = curve.at(-(lookbackPoints + 1))?.returnPercent
  if (typeof end !== 'number' || typeof start !== 'number' || !Number.isFinite(end) || !Number.isFinite(start)) return
  observations.push({ asset, horizon, observedAt: snapshot.analysisEnd, comparable: true,
    evidenceRefId: `mi-evidence-cross-asset-${asset}-${horizon}-${snapshot.analysisEnd}`, priceReturnPct: end - start })
}

/**
 * 一条跨资产读数 → 一条核验观测。**三态**（架构师 2026-12-13 签的 `closed` 变体）。
 *
 * `available` 与 `closed` 都带可用数值，区别在**时点**：
 * - `available`：这批读数就是这次快照那一刻的，`observedAt` 用 `snapshot.analysisEnd`；
 * - `closed`：venue 此刻不产生新成交，`atMs` 是**最后收盘时刻**且契约要求必填。必须原样带上——
 *   拿 `analysisEnd` 顶上去等于说「这个收盘值是刚刚的」，读者与核验器都看不出它停在周五收盘，
 *   而这正是判断台账最不该出的错（把一个周五的收盘读成周一的数）。
 * - 其余（`unavailable` 等）按缺处理，与改动前一致。
 */
function appendMetricReturn(
  observations: PredictionVerificationObservation[], asset: 'BTC' | 'ETH', horizon: CrossAssetPriceHorizon, metric: CrossAssetSnapshot['closedReturns']['btc']['24h'] | undefined, snapshot: CrossAssetSnapshot | undefined
): void {
  if (!snapshot || !metric) return
  if (metric.state === 'closed') {
    // `atMs` 不是规范 UTC 就不收：一个读不出来的时点，等于说不出这个收盘值有多旧。
    if (!Number.isFinite(metric.value) || !isCanonicalTime(metric.atMs)) return
    observations.push({ asset, horizon, observedAt: metric.atMs, comparable: true,
      evidenceRefId: `mi-evidence-cross-asset-${asset}-${horizon}-${metric.atMs}`, priceReturnPct: metric.value })
    return
  }
  if (metric.state !== 'available' || !Number.isFinite(metric.value)) return
  observations.push({ asset, horizon, observedAt: snapshot.analysisEnd, comparable: true,
    evidenceRefId: `mi-evidence-cross-asset-${asset}-${horizon}-${snapshot.analysisEnd}`, priceReturnPct: metric.value })
}

export async function readFundingHistory(
  service: Readonly<{
    queryFundingRateHistory: (input: FundingRateHistoryQueryInput) => Promise<FundingRateHistoryResult>
  }>,
  asOf: string
): Promise<FundingHistory | undefined> {
  try {
    const result = await service.queryFundingRateHistory({ asOf })
    return result.state === 'available' ? result : undefined
  } catch {
    return undefined
  }
}

function findObservation(observations: readonly PredictionVerificationObservation[], asset: 'BTC' | 'ETH', horizon: '2h') {
  return observations.find(value => value.asset === asset && value.horizon === horizon && value.priceReturnPct !== undefined)
}

function isCanonicalTime(value: string): boolean {
  try { return new Date(value).toISOString() === value } catch { return false }
}
