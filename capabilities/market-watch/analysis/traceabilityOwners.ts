import {
  analyzeCrossAssetHistory,
  crossAssetAnalyticsPolicy,
  crossAssetContractPolicy,
  crossAssetFlatBand,
  crossAssetLegDirection,
  crossAssetMacroCurvePolicy,
  crossAssetMacroCurves,
  crossAssetObservationPolicy,
  crossAssetPolicy,
  crossAssetReadingPolicy,
  resolveCrossAssetReading
} from '@capabilities/market-watch/browser'
import { barRetentionPolicy } from '@capabilities/data-sources'
import { configureTraceabilityOwners } from '@platform/ai/analysis-run/provenance/traceabilityCatalog'

/**
 * 口径溯源的 owner 装配：归 market-watch（策略常量、函数与保留期口径的 owner 都在本能力或
 * data-sources 里）。
 *
 * 平台 provenance 机制只拿 ref id 与函数名；真正的策略值与函数由装配期从这里注入
 * （`platform/ai/analysis-run/provenance/traceabilityCatalog.ts` 的 `configureTraceabilityOwners`）。
 * 每个 ref id 指向能力自己的策略常量，回答时现读，不抄一份快照到平台。
 */
export function registerTraceabilityOwners(): void {
  configureTraceabilityOwners({
    policyRefs: {
      'flat-band.dxy': () => crossAssetObservationPolicy.flatPercent.dxy,
      'flat-band.gold': () => crossAssetObservationPolicy.flatPercent.gold,
      'flat-band.index': () => crossAssetObservationPolicy.flatPercent.index,
      'flat-band.btc': () => crossAssetObservationPolicy.flatPercent.btc,
      // 窗口缩放：1h 档位放大到 24h 用的倍数（√24）。判读只用 24H，所以这里就是那一个数。
      'band.window-scale-24h': () => crossAssetFlatBand('index', '24h') / crossAssetObservationPolicy.flatPercent.index,
      'reading.window': () => crossAssetReadingPolicy.window,
      'correlation.interval': () => crossAssetPolicy.interval,
      'correlation.minimumPairs': () => crossAssetContractPolicy.minimumPairs,
      'correlation.expectedPairs': () => crossAssetContractPolicy.expectedPairs,
      'retention.hot-ms': () => barRetentionPolicy.hotMs,
      'retention.cold-ms': () => barRetentionPolicy.coldMs,
      'chart.stride-7d': () => crossAssetAnalyticsPolicy.curveStride['7d'],
      'macro.carry-ms': () => crossAssetMacroCurvePolicy.maxCarryMs,
      'macro.anchor-lookback-ms': () => crossAssetMacroCurvePolicy.anchorLookbackMs,
      // 5 分钟网格的 owner 是契约（线协议校验用的同一个数）；`crossAssetPolicy` 里的那个路径不是它的形状。
      'bar.interval-ms': () => crossAssetContractPolicy.intervalMs
    },
    functionRefs: {
      crossAssetLegDirection,
      resolveCrossAssetReading,
      analyzeCrossAssetHistory,
      crossAssetMacroCurves
    }
  })
}
