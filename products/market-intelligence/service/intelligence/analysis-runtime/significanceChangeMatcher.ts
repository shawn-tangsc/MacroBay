/**
 * 产品侧绑定壳：显著变化比对机制在 `platform/ai/analysis-run/run/significanceChangeMatcher`；
 * 这里保留本产品的证据引用键解析（`eventKeyOfEvidenceRef`，归 macro-research 公开入口）与
 * 共享身份键的旧导出，调用方一行不改。
 */
export {
  diffSignificance,
  type SignificanceBaseline,
  type SignificanceCalendarEventLike,
  type SignificanceProviderObservationLike,
  type SignificanceSignal,
  type SignificanceSignalKind
} from '@platform/ai/analysis-run/run/significanceChangeMatcher'
export { firstSeenReleaseWindowMs, semanticKeyOf, type PreviousFactKey } from '@capabilities/shared-contracts'
export { eventKeyOfEvidenceRef } from '@capabilities/macro-research/browser'
